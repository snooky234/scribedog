import * as vscode from "vscode";

import { VAULT_ROOT, type DroppedFile, type VaultRpcMethod } from "../../src/vscode/protocol";
import { toVaultPath, VaultPathError, vaultSegments, writableVaultSegments } from "./vaultPaths";

// The vault storage the webview calls over RPC (src/platform/vscode/), on
// top of vscode.workspace.fs. Every path from the webview goes through
// vaultSegments (vaultPaths.ts) before it touches the filesystem, and every
// path it writes, moves or deletes through writableVaultSegments.

/** A workspace URI as the webview sees it: /vault/..., or null outside the root. */
export function vaultPathOf(root: vscode.Uri, uri: vscode.Uri): string | null {
  return toVaultPath(root, uri, uri.scheme === "file" && process.platform === "win32");
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }

  // Older hosts deliver typed arrays as plain objects or arrays.
  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[]);
  }

  if (value && typeof value === "object") {
    return Uint8Array.from(Object.values(value as Record<string, number>));
  }

  throw new VaultPathError("Expected binary data");
}

const SKIPPED_FOLDERS = "**/{node_modules,.git,.scribedog}/**";

export class VaultBridge {
  constructor(private readonly root: vscode.Uri) {}

  uriOf(path: unknown): vscode.Uri {
    const segments = vaultSegments(path);
    return segments.length === 0 ? this.root : vscode.Uri.joinPath(this.root, ...segments);
  }

  writableUriOf(path: unknown): vscode.Uri {
    return vscode.Uri.joinPath(this.root, ...writableVaultSegments(path));
  }

  async call(method: VaultRpcMethod, args: unknown[]): Promise<unknown> {
    const fs = vscode.workspace.fs;

    switch (method) {
      case "exists":
        try {
          await fs.stat(this.uriOf(args[0]));
          return true;
        } catch {
          return false;
        }
      case "stat": {
        const info = await fs.stat(this.uriOf(args[0]));
        return {
          isFile: (info.type & vscode.FileType.File) !== 0,
          isDirectory: (info.type & vscode.FileType.Directory) !== 0,
          isSymlink: (info.type & vscode.FileType.SymbolicLink) !== 0,
          size: info.size,
          mtimeMs: info.mtime,
          birthtimeMs: info.ctime
        };
      }
      case "readDir": {
        const entries = await fs.readDirectory(this.uriOf(args[0]));
        return entries.map(([name, type]) => ({
          name,
          isFile: (type & vscode.FileType.File) !== 0,
          isDirectory: (type & vscode.FileType.Directory) !== 0,
          isSymlink: (type & vscode.FileType.SymbolicLink) !== 0
        }));
      }
      case "mkdir":
        // The root exists already, and is no place to create.
        if (vaultSegments(args[0]).length === 0) {
          return null;
        }

        await fs.createDirectory(this.writableUriOf(args[0]));
        return null;
      case "readTextFile":
        return new TextDecoder().decode(await fs.readFile(this.uriOf(args[0])));
      case "writeTextFile":
        await fs.writeFile(this.writableUriOf(args[0]), new TextEncoder().encode(String(args[1])));
        return null;
      case "readFile":
        // A copy into a plain Uint8Array: fs.readFile hands back a Node
        // Buffer, whose toJSON() runs before VS Code's message serializer
        // can treat it as binary, so the webview got {type:"Buffer",data}
        // and every image showed as broken.
        return new Uint8Array(await fs.readFile(this.uriOf(args[0])));
      case "resolveDropped":
        return await this.resolveDropped(args);
      case "writeFile":
        await fs.writeFile(this.writableUriOf(args[0]), toBytes(args[1]));
        return null;
      case "rename":
        await fs.rename(this.writableUriOf(args[0]), this.writableUriOf(args[1]), { overwrite: false });
        return null;
      case "remove": {
        const options = (args[1] ?? {}) as { recursive?: boolean };
        // The trash, not a hard delete: the editor runs on real
        // repositories, so anything it removes must be recoverable.
        await fs.delete(this.writableUriOf(args[0]), { recursive: options.recursive === true, useTrash: true });
        return null;
      }
      case "listMarkdownFiles": {
        const files = await vscode.workspace.findFiles(
          new vscode.RelativePattern(this.uriOf(args[0]), "**/*.md"),
          SKIPPED_FOLDERS,
          5000
        );

        return files
          .map((uri) => vaultPathOf(this.root, uri))
          .filter((path): path is string => path !== null)
          .map((filePath) => ({
            filePath,
            relativePath: filePath.slice(VAULT_ROOT.length + 1),
            mtimeMs: 0
          }));
      }
      default: {
        const unknownMethod: never = method;
        throw new VaultPathError(`Unknown method: ${String(unknownMethod)}`);
      }
    }
  }

  // What VS Code's explorer puts on a drag: URIs ("file:///c%3A/...") in
  // text/uri-list, plain paths in its "codefiles" entry. An image from
  // outside the workspace is copied into images/ (the app's convention), up
  // to a size an editor should embed, and only because the user dragged or
  // picked that very file.
  private async resolveDropped(args: unknown[]): Promise<DroppedFile[]> {
    const entries = Array.isArray(args[0]) ? (args[0] as unknown[]).filter((e): e is string => typeof e === "string") : [];
    const seen = new Set<string>();
    const result: DroppedFile[] = [];

    for (const entry of entries.slice(0, 50)) {
      let uri: vscode.Uri;

      try {
        uri = /^[a-z][a-z0-9+.-]+:\/\//i.test(entry) ? vscode.Uri.parse(entry, true) : vscode.Uri.file(entry);
      } catch {
        continue;
      }

      const key = uri.toString().toLowerCase();

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      const name = uri.path.split("/").pop() ?? "";
      const kind = IMAGE_EXTENSION.test(name) ? "image" : /\.md$/i.test(name) ? "markdown" : "other";
      let vaultPath = vaultPathOf(this.root, uri);

      if (!vaultPath && kind === "image") {
        try {
          const info = await vscode.workspace.fs.stat(uri);

          if (info.size <= MAX_DROPPED_IMAGE_BYTES) {
            const target = await this.freeImageUri(name);
            await vscode.workspace.fs.copy(uri, target, { overwrite: false });
            vaultPath = vaultPathOf(this.root, target);
          }
        } catch {
          vaultPath = null;
        }
      }

      result.push({ name, vaultPath, kind });
    }

    return result;
  }

  /** images/<name>, or images/<stem>-2.<ext> and so on when that is taken. */
  private async freeImageUri(name: string): Promise<vscode.Uri> {
    const folder = vscode.Uri.joinPath(this.root, "images");
    await vscode.workspace.fs.createDirectory(folder);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : "";

    for (let index = 1; index < 1000; index += 1) {
      const candidate = vscode.Uri.joinPath(folder, index === 1 ? name : `${stem}-${index}${extension}`);

      try {
        await vscode.workspace.fs.stat(candidate);
      } catch {
        return candidate;
      }
    }

    throw new VaultPathError(`No free name for ${name} in images/`);
  }
}

const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const MAX_DROPPED_IMAGE_BYTES = 25 * 1024 * 1024;
