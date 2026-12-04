// Copies the repository's license files next to the manifest, where vsce
// picks them up: LICENSE (ScribeDog's own MIT license) and
// THIRD_PARTY_LICENSES.md, the copyright and license notices of every bundled
// npm package and font. MIT, BSD, ISC, Apache-2.0 and OFL all require those
// notices to travel with the code, and the extension has no settings dialog
// to show them in like the app does. Copies rather than committed duplicates,
// so there is one file to keep current.
import { copyFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const extensionRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(extensionRoot, "..");

for (const name of ["LICENSE", "THIRD_PARTY_LICENSES.md"]) {
  copyFileSync(resolve(repoRoot, name), resolve(extensionRoot, name));
}

console.log("prepare-package: copied LICENSE and THIRD_PARTY_LICENSES.md");
