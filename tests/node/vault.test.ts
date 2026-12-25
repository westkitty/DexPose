import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { Workspace } from "../../src/server/workspace.ts";
import { code, fixture, privateIdentity, temp, workbench } from "./helpers.ts";

test("an approved identity imports, and originals are never written", (t) => {
  const w = workbench(t), dir = temp(t), manifest = privateIdentity(dir);
  fs.chmodSync(path.join(dir, "front.png"), 0o400);
  const before = fs.statSync(path.join(dir, "front.png"));
  const summary = w.vault.import(manifest);
  assert.equal(summary.state, "verified");
  assert.equal(w.vault.import(manifest).id, summary.id, "importing the same revision twice is harmless");
  assert.ok(w.vault.image(summary.id, summary.images[0]!.sha256).bytes.length > 0);
  const after = fs.statSync(path.join(dir, "front.png"));
  assert.deepEqual([after.mtimeMs, after.size, after.mode], [before.mtimeMs, before.size, before.mode]);
  assert.deepEqual(fs.readdirSync(w.workspace.path("assets")), [], "originals are not copied into the workspace");
});

const rejected: Array<[string, string, (m: any) => void]> = [
  ["no approval", "APPROVAL_MISSING", (m) => { delete m.approval; }],
  ["pending approval", "APPROVAL_NOT_GRANTED", (m) => { m.approval.status = "pending"; }],
  ["another event", "APPROVAL_MISMATCH", (m) => { m.approval.eventId = "event-2"; }],
  ["another revision", "APPROVAL_MISMATCH", (m) => { m.approval.revision = 2; }],
  ["unapproved image", "HASH_LIST_MISMATCH", (m) => { m.identity.referenceHashes = ["0".repeat(64)]; }],
  ["wrong bytes", "HASH_MISMATCH", (m) => { m.identity.referenceHashes = [m.references[0].sha256 = "0".repeat(64)]; }],
  ["wrong anatomy", "ANATOMY_MISMATCH", (m) => { m.references[0].anatomy = "canine"; }],
  ["no anatomy", "ANATOMY_MISSING", (m) => { m.identity.anatomy = m.references[0].anatomy = "unspecified"; }],
  ["parent path", "VAULT_PATH_TRAVERSAL", (m) => { m.references[0].file = "../front.png"; }],
  ["absolute path", "VAULT_PATH_TRAVERSAL", (m) => { m.references[0].file = "/etc/hosts"; }],
  ["missing file", "VAULT_FILE_MISSING", (m) => { m.references[0].file = "gone.png"; }],
  ["unknown field", "CONTRACT_INVALID", (m) => { m.autoApprove = true; }],
  ["another format", "MANIFEST_UNKNOWN", (m) => { m.kind = "other"; }],
];
for (const [name, expected, change] of rejected) {
  test(`identity import refuses: ${name}`, (t) => {
    const w = workbench(t);
    assert.throws(() => w.vault.import(privateIdentity(temp(t), { change })), code(expected));
    assert.deepEqual(w.vault.list(), []);
  });
}

test("symbolic links cannot reach outside the manifest folder", (t) => {
  const w = workbench(t), dir = temp(t), outside = temp(t);
  fs.writeFileSync(path.join(outside, "front.png"), fixture("identities/fixture-courier/front.png"));
  const direct = privateIdentity(path.join(dir, "a"));
  fs.rmSync(path.join(dir, "a/front.png"));
  fs.symlinkSync(path.join(outside, "front.png"), path.join(dir, "a/front.png"));
  assert.throws(() => w.vault.import(direct), code("VAULT_SYMLINK"));
  const nested = privateIdentity(path.join(dir, "b"), { change: (m) => { m.references[0].file = "link/front.png"; } });
  fs.symlinkSync(outside, path.join(dir, "b/link"));
  assert.throws(() => w.vault.import(nested), code("VAULT_PATH_TRAVERSAL"));
  assert.throws(() => w.vault.import("relative/manifest.json"), code("MANIFEST_PATH"));
  assert.throws(() => w.vault.import("/etc/hosts"), code("MANIFEST_PATH"));
});

test("revisions only move forward, and changed content needs a new revision", (t) => {
  const w = workbench(t), dir = temp(t);
  w.vault.import(privateIdentity(dir, { revision: 2 }));
  assert.throws(() => w.vault.import(privateIdentity(path.join(dir, "old"), { revision: 1 })), code("REVISION_ROLLBACK"));
  assert.throws(() => w.vault.import(privateIdentity(path.join(dir, "same"), { revision: 2, name: "Someone Else" })), code("REVISION_CONFLICT"));
  assert.equal(w.vault.import(privateIdentity(path.join(dir, "new"), { revision: 3 })).identity!.approvedRevision, 3);
});

test("a manifest edited after import stops verifying", (t) => {
  const w = workbench(t), manifest = privateIdentity(temp(t));
  w.vault.import(manifest);
  fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace("remove the scar", "nothing at all"));
  const [entry] = w.vault.list();
  assert.equal(entry!.state, "failed");
  assert.equal(entry!.problem!.code, "MANIFEST_CHANGED");
});

test("a workspace that Git would track is refused", (t) => {
  const dir = temp(t);
  execFileSync("git", ["init", "-q", dir]);
  assert.throws(() => new Workspace(path.join(dir, "ws")), code("WORKSPACE_IN_GIT"));
  fs.writeFileSync(path.join(dir, ".gitignore"), "ws/\n");
  new Workspace(path.join(dir, "ws"));
});
