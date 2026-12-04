import { VAULT_ROOT } from "../../src/vscode/protocol";

// The webview sees the workspace folder as a virtual vault at /vault (like the
// browser edition does), so ScribeDog's POSIX path arithmetic works unchanged
// and a Windows drive letter never reaches the frontend. These two functions
// are the security boundary between the two: every path the webview sends
// goes through vaultSegments, and anything that does not land inside the
// vault root is refused. Kept free of the vscode module so it can be tested.

export class VaultPathError extends Error {}

/** The parts of a vscode.Uri that decide whether one lies inside another. */
export type UriParts = { scheme: string; authority: string; path: string };

function normalizePosix(path: string): string {
  const parts: string[] = [];

  for (const segment of path.split("/")) {
    if (!segment || segment === ".") {
      continue;
    }

    if (segment === "..") {
      parts.pop();
      continue;
    }

    parts.push(segment);
  }

  return "/" + parts.join("/");
}

/** The vault-relative segments of a virtual path, or a refusal. */
export function vaultSegments(path: unknown): string[] {
  if (typeof path !== "string" || !path.startsWith("/")) {
    throw new VaultPathError(`Not a vault path: ${String(path)}`);
  }

  // A backslash is an ordinary character in a URI path but a separator for
  // the Windows filesystem behind it, so "..\" would climb out of the root.
  if (path.includes("\\") || path.includes("\0")) {
    throw new VaultPathError(`Not a vault path: ${path}`);
  }

  const normalized = normalizePosix(path);

  if (normalized !== VAULT_ROOT && !normalized.startsWith(`${VAULT_ROOT}/`)) {
    throw new VaultPathError(`Outside the vault: ${path}`);
  }

  return normalized
    .slice(VAULT_ROOT.length)
    .split("/")
    .filter((segment) => segment.length > 0);
}

const META_FOLDER = ".scribedog";

/**
 * The segments of a path the webview may write to, or a refusal. A name
 * starting with a dot is off limits, except ScribeDog's own metadata folder:
 * the editor never writes anywhere else with such a name, while `.git/hooks`,
 * `.vscode/tasks.json` or `.envrc` are where a written file turns into code
 * that runs. This keeps a flaw in the webview from becoming more than that.
 */
export function writableVaultSegments(path: unknown): string[] {
  const segments = vaultSegments(path);

  if (segments.length === 0) {
    throw new VaultPathError(`Not writable: ${String(path)}`);
  }

  if (segments[0] !== META_FOLDER && segments.some((segment) => segment.startsWith("."))) {
    throw new VaultPathError(`Not writable: ${String(path)}`);
  }

  return segments;
}

/**
 * The virtual path of a file inside the root, or null when it lies outside.
 * `ignoreCase` is for Windows file URIs: a drag can spell the drive "C:"
 * where the workspace says "c:".
 */
export function toVaultPath(root: UriParts, uri: UriParts, ignoreCase: boolean): string | null {
  const rootPath = root.path.endsWith("/") ? root.path : `${root.path}/`;
  const fold = (value: string) => (ignoreCase ? value.toLowerCase() : value);

  if (uri.scheme !== root.scheme || uri.authority !== root.authority || !fold(uri.path).startsWith(fold(rootPath))) {
    return null;
  }

  const relative = uri.path.slice(rootPath.length);

  // A path that climbs back out ("/root/../other") only looks like it is inside.
  if (relative.split("/").includes("..")) {
    return null;
  }

  return `${VAULT_ROOT}/${relative}`;
}
