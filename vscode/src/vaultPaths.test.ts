import { describe, expect, it } from "vitest";

import { toVaultPath, vaultSegments, VaultPathError } from "./vaultPaths";

const root = { scheme: "file", authority: "", path: "/c:/Users/me/notes" };
const file = (path: string) => ({ scheme: "file", authority: "", path });

describe("vaultSegments", () => {
  it("splits a path inside the vault", () => {
    expect(vaultSegments("/vault/images/a b.png")).toEqual(["images", "a b.png"]);
    expect(vaultSegments("/vault")).toEqual([]);
    expect(vaultSegments("/vault/./x/../y.md")).toEqual(["y.md"]);
  });

  it.each([
    "/vault/../etc/passwd",
    "/vault/a/../../x",
    "/vaultx/a.md",
    "/other/a.md",
    "vault/a.md",
    "/vault/..\\..\\x",
    "/vault/a\0.md",
    42,
    null
  ])("refuses %j", (path) => {
    expect(() => vaultSegments(path)).toThrow(VaultPathError);
  });
});

describe("toVaultPath", () => {
  it("maps a file inside the root", () => {
    expect(toVaultPath(root, file("/c:/Users/me/notes/sub/a.md"), false)).toBe("/vault/sub/a.md");
  });

  it("refuses a file outside the root, also one whose name only starts like it", () => {
    expect(toVaultPath(root, file("/c:/Users/me/other/a.md"), false)).toBeNull();
    expect(toVaultPath(root, file("/c:/Users/me/notes2/a.md"), false)).toBeNull();
    expect(toVaultPath(root, file("/c:/Users/me/notes/../other/a.md"), false)).toBeNull();
  });

  it("refuses another scheme or authority", () => {
    expect(toVaultPath(root, { scheme: "untitled", authority: "", path: "/c:/Users/me/notes/a.md" }, false)).toBeNull();
    expect(toVaultPath(root, { scheme: "file", authority: "server", path: "/c:/Users/me/notes/a.md" }, false)).toBeNull();
  });

  it("compares without case only when asked to (Windows)", () => {
    expect(toVaultPath(root, file("/C:/Users/me/notes/a.md"), true)).toBe("/vault/a.md");
    expect(toVaultPath(root, file("/C:/Users/me/notes/a.md"), false)).toBeNull();
  });

  it("accepts a root given with a trailing slash", () => {
    expect(toVaultPath({ ...root, path: `${root.path}/` }, file("/c:/Users/me/notes/a.md"), false)).toBe("/vault/a.md");
  });
});
