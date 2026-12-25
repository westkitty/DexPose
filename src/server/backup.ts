/** Back up and restore a workspace as one checksummed zip. */
import fs from "node:fs";
import path from "node:path";
import { canonicalJson } from "../contracts/canonical.ts";
import { AppError } from "../contracts/errors.ts";
import { asObject } from "../contracts/types.ts";
import { readZip, writeZip } from "../export/zip.ts";
import type { FileMap } from "../export/zip.ts";
import { hash } from "./assets.ts";
import { DEFAULT_SETTINGS, Workspace } from "./workspace.ts";
import { readFolder } from "./workbench.ts";

const INCLUDED = /^(references\.json|vault\/index\.json|projects\/[a-z0-9-]+\.json|exports\/[a-z0-9-]+\/.+|renders\/render-[0-9a-f]+\/.+|assets\/(index\.json|[0-9a-f]{64}\.(png|jpg|webp)))$/;

/** Identity originals live outside the workspace, so they are listed but never copied. */
export function createBackup(workspace: Workspace): { zip: Uint8Array; files: number; originalsToBackUp: string[] } {
  const all = readFolder(workspace.root);
  const files: FileMap = new Map();
  for (const [name, data] of all) if (INCLUDED.test(name)) files.set(name, data);
  const vault = (workspace.readJson("vault/index.json") ?? {}) as Record<string, { manifestPath: string }>;
  const checksums = Object.fromEntries([...files].map(([name, data]) => [name, hash(data)]));
  files.set("backup.json", new TextEncoder().encode(canonicalJson({ kind: "dexpose.backup", schemaVersion: 1, createdAt: new Date().toISOString(), checksums })));
  return { zip: writeZip(files), files: files.size - 1, originalsToBackUp: Object.values(vault).map((v) => path.dirname(v.manifestPath)) };
}

/** Restores into an empty or new folder only. Network and agent access come back switched off. */
export async function restoreBackup(zip: Uint8Array, target: string): Promise<{ files: number }> {
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new AppError("RESTORE_NOT_EMPTY", "Choose an empty folder. Restoring never overwrites a workspace.", 409);
  const files = await readZip(zip, { entries: 20_000, total: 2 * 1024 ** 3 });
  const invalid = (why: string) => new AppError("BACKUP_INVALID", `This backup cannot be restored: ${why}.`, 422);
  const header = files.get("backup.json");
  if (!header) throw invalid("backup.json is missing");
  let info: Record<string, unknown>;
  try { info = asObject(JSON.parse(new TextDecoder().decode(header)), "backup"); } catch { throw invalid("backup.json is damaged"); }
  if (info.kind !== "dexpose.backup" || info.schemaVersion !== 1) throw invalid("it is not a DexPose backup");
  const checksums = asObject(info.checksums, "backup.checksums");
  files.delete("backup.json");
  if (files.size !== Object.keys(checksums).length) throw invalid("its file list does not match");
  for (const [name, data] of files) {
    if (!INCLUDED.test(name)) throw invalid("it contains an unexpected file");
    if (checksums[name] !== hash(data)) throw invalid("a file failed its checksum");
  }
  const workspace = new Workspace(target);
  for (const [name, data] of files) workspace.write(name, data);
  workspace.writeJson("settings.json", DEFAULT_SETTINGS);
  return { files: files.size };
}
