import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { REPO_ROOT } from "../../src/server/workbench.ts";

const read = (name: string) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, name), "utf8"));

test("dependencies are pinned, come from npm, and have permissive licenses", () => {
  const manifest = read("package.json"), lock = read("package-lock.json");
  for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) assert.match(String(version), /^\d+\.\d+\.\d+$/, `${name} is not pinned`);
  const allowed = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "BlueOak-1.0.0"]);
  for (const [name, entry] of Object.entries(lock.packages as Record<string, { license?: string; resolved?: string; integrity?: string; dev?: boolean }>)) {
    if (name === "") continue;
    assert.ok(entry.resolved?.startsWith("https://registry.npmjs.org/") && entry.integrity, `${name} has no verified source`);
    // axe-core is MPL-2.0. It is used unmodified for testing and is never distributed.
    assert.ok(allowed.has(entry.license ?? "") || (name === "node_modules/axe-core" && entry.dev), `${name}: ${entry.license}`);
  }
});
