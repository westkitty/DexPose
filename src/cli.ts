#!/usr/bin/env node
/** Command line entry point. */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { AppError } from "./contracts/errors.ts";
import { verifyPacket } from "./export/packet.ts";
import { readZip } from "./export/zip.ts";
import { createBackup, restoreBackup } from "./server/backup.ts";
import { REPO_ROOT, Workbench, readFolder } from "./server/workbench.ts";
import { Workspace } from "./server/workspace.ts";

const HELP = `DexPose

  serve [--port 4173] [--open]              Start the workbench
  mcp                                       Serve read-only agent tools over stdio
  probe                                     Check the online gallery with one generic search
  import-identity <manifest.json>           Add an approved identity to the vault
  verify-packet <folder or .zip>            Check an exported packet offline
  backup <file.zip>                         Back up the workspace
  restore <file.zip> <empty folder>         Restore a backup
  render-plan <packet> <workflow.json>      Show what a ComfyUI render would send
  render <packet> <workflow.json> --approve <digest>
  review-render <render> accept|reject [note]

Options
  --workspace <folder>   Defaults to DEXPOSE_WORKSPACE, then ./workspace
  --comfyui <address>    Defaults to http://127.0.0.1:8188
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    port: { type: "string", default: "4173" }, open: { type: "boolean", default: false }, workspace: { type: "string" },
    approve: { type: "string" }, comfyui: { type: "string" }, help: { type: "boolean", short: "h", default: false },
  } });
  const [command, ...args] = positionals;
  const root = path.resolve(values.workspace ?? process.env.DEXPOSE_WORKSPACE ?? path.join(REPO_ROOT, "workspace"));
  const need = (count: number) => { if (args.length < count) throw new AppError("USAGE", "Something is missing from this command. Run it with --help."); };
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  if (values.help || command === undefined) { console.log(HELP); return; }

  switch (command) {
    case "serve": {
      const { startServer } = await import("./server/http.ts");
      const port = Number(values.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new AppError("USAGE", "The port has to be a number up to 65535.");
      const server = await startServer(new Workbench({ workspace: root }), port);
      console.log(`DexPose is running on this computer only.\n\n  ${server.url}\n\nWorkspace: ${root}\nThe address contains a private session key. Press Control-C to stop.`);
      if (values.open && process.platform === "darwin") execFile("open", [server.url]);
      const stop = () => { void server.close().then(() => process.exit(0)); };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      return;
    }
    case "mcp": {
      const { serveStdio } = await import("./mcp/server.ts");
      if (!fs.existsSync(root)) new Workspace(root);
      await serveStdio(new Workbench({ workspace: root, readOnly: true }));
      return;
    }
    case "probe": print(await (await import("./providers/probe.ts")).probe()); return;
    case "import-identity": need(1); print(new Workbench({ workspace: root }).vault.import(path.resolve(args[0]!))); return;
    case "verify-packet": {
      need(1);
      const target = path.resolve(args[0]!);
      const files = fs.statSync(target).isDirectory() ? readFolder(target) : await readZip(new Uint8Array(fs.readFileSync(target)));
      const packet = await verifyPacket(files);
      print({ verified: true, title: packet.composition.title, canonical: packet.canonical, status: packet.validation.status, contentDigest: packet.contentDigest, files: files.size });
      return;
    }
    case "backup": {
      need(1);
      const { zip, files, originalsToBackUp } = createBackup(new Workspace(root));
      fs.writeFileSync(path.resolve(args[0]!), zip, { flag: "wx", mode: 0o600 });
      print({ files, bytes: zip.length, notIncluded: { identityFolders: originalsToBackUp } });
      return;
    }
    case "restore": need(2); print(await restoreBackup(new Uint8Array(fs.readFileSync(path.resolve(args[0]!))), path.resolve(args[1]!))); return;
    case "render-plan":
    case "render": {
      need(2);
      const { ComfyUiAdapter } = await import("./renderers/comfyui.ts");
      const adapter = new ComfyUiAdapter(new Workbench({ workspace: root }), values.comfyui);
      const workflow = fs.readFileSync(path.resolve(args[1]!), "utf8");
      print(command === "render-plan" ? await adapter.plan(args[0]!, workflow) : await adapter.submit(args[0]!, workflow, values.approve ?? ""));
      return;
    }
    case "review-render": {
      need(2);
      if (args[1] !== "accept" && args[1] !== "reject") throw new AppError("USAGE", "Say accept or reject.");
      const { reviewRender } = await import("./renderers/comfyui.ts");
      print(reviewRender(new Workbench({ workspace: root }), args[0]!, args[1] === "accept" ? "accepted" : "rejected", args.slice(2).join(" ")));
      return;
    }
    default: throw new AppError("USAGE", `There is no “${command}” command. Run with --help.`);
  }
}

main().catch((error: unknown) => {
  const usage = error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS");
  if (error instanceof AppError) console.error(`${error.message} [${error.code}]`);
  else if (usage || (error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "EEXIST") console.error((error as Error).message);
  else console.error(error);
  process.exitCode = 1;
});
