/** The private folder on disk: settings, vault index, projects, assets and exports. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalJson } from "../contracts/canonical.ts";
import { AppError } from "../contracts/errors.ts";
import { asBoolean, asObject } from "../contracts/types.ts";

export interface Settings {
  /** Lets searches and image downloads reach the online gallery. */
  networkEnabled: boolean;
  /** Lets connected agents read packets and compositions bound to a private identity. */
  agentIdentityAccess: boolean;
}

export const DEFAULT_SETTINGS: Settings = { networkEnabled: false, agentIdentityAccess: false };

export class Workspace {
  readonly root: string;
  readonly readOnly: boolean;

  constructor(root: string, options: { readOnly?: boolean } = {}) {
    this.root = path.resolve(root);
    this.readOnly = options.readOnly ?? false;
    if (this.readOnly) {
      if (!fs.existsSync(this.root)) throw new AppError("WORKSPACE_MISSING", "The workspace does not exist yet. Start DexPose once first.", 404);
      return;
    }
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    assertOutsideGit(this.root);
    for (const dir of ["projects", "assets", "exports", "vault"]) fs.mkdirSync(path.join(this.root, dir), { recursive: true, mode: 0o700 });
  }

  path(...parts: string[]): string {
    const full = path.resolve(this.root, ...parts);
    if (full !== this.root && !full.startsWith(this.root + path.sep)) throw new AppError("PATH_ESCAPE", "Blocked a path outside the workspace.", 400);
    return full;
  }

  readJson(relative: string): unknown {
    let text: string;
    try { text = fs.readFileSync(this.path(relative), "utf8"); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    try { return JSON.parse(text); } catch {
      throw new AppError("WORKSPACE_DAMAGED", `A workspace file is damaged: ${relative}. Restore it from a backup.`, 500);
    }
  }

  writeJson(relative: string, value: unknown): void { this.write(relative, canonicalJson(value)); }

  /** Writes to a temporary file and renames it, so an interruption never leaves half a file. */
  write(relative: string, data: string | Uint8Array): void {
    this.assertWritable();
    const target = this.path(relative);
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    try {
      fs.writeFileSync(temporary, data, { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, target);
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      throw error;
    }
  }

  assertWritable(): void {
    if (this.readOnly) throw new AppError("READ_ONLY", "This connection can only read.", 403);
  }

  settings(): Settings {
    const stored = this.readJson("settings.json");
    if (stored === undefined) return { ...DEFAULT_SETTINGS };
    const o = asObject(stored, "settings");
    return { networkEnabled: asBoolean(o.networkEnabled, "settings.networkEnabled"), agentIdentityAccess: asBoolean(o.agentIdentityAccess, "settings.agentIdentityAccess") };
  }

  updateSettings(change: Partial<Settings>): Settings {
    const next = { ...this.settings(), ...change };
    this.writeJson("settings.json", next);
    return next;
  }
}

/** Refuses a workspace that Git would pick up. */
function assertOutsideGit(root: string): void {
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim();
  try { if (git("rev-parse", "--is-inside-work-tree") !== "true") return; } catch { return; }
  try { git("check-ignore", "-q", path.join(root, "settings.json")); } catch {
    throw new AppError("WORKSPACE_IN_GIT", "The workspace is inside a Git repository that does not ignore it. Choose another folder with DEXPOSE_WORKSPACE.", 500);
  }
}
