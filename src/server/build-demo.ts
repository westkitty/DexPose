/** Builds the public demo: static files and synthetic fixtures only. */
import fs from "node:fs";
import path from "node:path";
import { BROWSER_MODULES, browserModule } from "./browser-modules.ts";
import { REPO_ROOT } from "./workbench.ts";

export function buildDemo(out: string): string[] {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const file of ["index.html", "styles.css", "app.js", ".nojekyll"]) fs.copyFileSync(path.join(REPO_ROOT, file), path.join(out, file));
  for (const dir of ["web", "fixtures"]) fs.cpSync(path.join(REPO_ROOT, dir), path.join(out, dir), { recursive: true, filter: (f) => !path.basename(f).startsWith(".") });
  for (const name of BROWSER_MODULES) {
    const file = path.join(out, "lib", `${name}.js`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, browserModule(name)!);
  }
  return (fs.readdirSync(out, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(out, path.join(e.parentPath, e.name))).sort();
}

if (import.meta.main) {
  const out = path.join(REPO_ROOT, "dist-pages");
  console.log(`${buildDemo(out).length} files written to ${out}`);
}
