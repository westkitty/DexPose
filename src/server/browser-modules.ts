/** Turns the pure TypeScript modules into browser JavaScript. No bundler is involved. */
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";

const SRC = path.resolve(import.meta.dirname, "..");

/** Only these may reach a browser. None of them imports from Node. */
export const BROWSER_MODULES = ["contracts/errors", "contracts/types", "contracts/canonical", "contracts/license", "composition/rules", "composition/prompt",
  "media/image", "export/zip", "export/packet", "providers/provider", "providers/catalog"] as const;

const cache = new Map<string, string>();

export function browserModule(name: string): string | null {
  if (!(BROWSER_MODULES as readonly string[]).includes(name)) return null;
  let code = cache.get(name);
  if (code === undefined) {
    code = stripTypeScriptTypes(fs.readFileSync(path.join(SRC, `${name}.ts`), "utf8")).replace(/(from\s+"\.{1,2}\/[^"]+)\.ts"/g, '$1.js"');
    cache.set(name, code);
  }
  return code;
}
