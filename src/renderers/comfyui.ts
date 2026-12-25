/**
 * ComfyUI adapter for an instance on this computer. The person supplies a workflow in API
 * format containing placeholders: {{prompt}}, {{negative}}, {{image:pose}}, {{image:depth}},
 * {{image:costume}}, {{image:expression}}, {{image:style}}, {{image:identity-1}} and so on.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { canonicalJson } from "../contracts/canonical.ts";
import { AppError } from "../contracts/errors.ts";
import { asObject } from "../contracts/types.ts";
import type { Packet } from "../contracts/types.ts";
import { REFERENCE_SLOTS } from "../composition/rules.ts";
import { MAX_IMAGE_BYTES, inspectImage } from "../media/image.ts";
import { hash } from "../server/assets.ts";
import type { Workbench } from "../server/workbench.ts";
import type { InputReceipt, RenderPlan, RenderRecord, RendererAdapter } from "./adapter.ts";

interface Input { slot: string; bytes: Uint8Array; sha256: string; extension: string; mediaType: string }
type Graph = Record<string, { class_type?: unknown; inputs?: Record<string, unknown> }>;

export function assertLoopback(endpoint: string): string {
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new AppError("RENDERER_ADDRESS", "The renderer address is not valid.", 400); }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search) {
    throw new AppError("RENDERER_ADDRESS", "The renderer has to run on this computer, for example http://127.0.0.1:8188.", 403);
  }
  return url.origin;
}

export class ComfyUiAdapter implements RendererAdapter {
  readonly id = "comfyui";
  readonly #workbench: Workbench;
  readonly #origin: string;
  readonly #timeoutMs: number;
  readonly #pollMs: number;

  constructor(workbench: Workbench, endpoint = "http://127.0.0.1:8188", options: { timeoutMs?: number; pollMs?: number } = {}) {
    this.#workbench = workbench;
    this.#origin = assertLoopback(endpoint);
    this.#timeoutMs = options.timeoutMs ?? 15 * 60_000;
    this.#pollMs = options.pollMs ?? 1000;
  }

  async #prepare(packetId: string, workflow: string): Promise<{ plan: RenderPlan; inputs: Input[]; packet: Packet; graph: Graph }> {
    const { packet } = await this.#workbench.packet(packetId);
    let graph: Graph;
    try { graph = asObject(JSON.parse(workflow), "workflow") as Graph; } catch { throw new AppError("WORKFLOW_INVALID", "The workflow is not valid JSON.", 422); }
    const nodes = Object.values(graph);
    if (nodes.length === 0 || nodes.some((n) => typeof n !== "object" || n === null || typeof n.class_type !== "string" || typeof n.inputs !== "object")) {
      throw new AppError("WORKFLOW_INVALID", "Export the workflow from ComfyUI in API format.", 422);
    }
    const inputs: Input[] = [];
    const add = (slot: string, bytes: Uint8Array, expected: string) => {
      const sha256 = hash(bytes);
      if (sha256 !== expected) throw new AppError("ASSET_TAMPERED", `The ${slot} image does not match the packet.`, 409);
      const info = inspectImage(bytes);
      inputs.push({ slot, bytes, sha256, extension: info.extension, mediaType: info.mediaType });
    };
    const warnings: string[] = [];
    for (const slot of REFERENCE_SLOTS) {
      const value = packet.composition.slots[slot];
      if (value?.kind !== "reference") continue;
      const asset = packet.assetManifest.find((a) => a.slot === slot);
      if (!asset?.sha256) { warnings.push(`The ${slot} image was never downloaded, so it cannot be sent.`); continue; }
      add(slot, (await this.#workbench.image(value.referenceId, "full")).bytes, asset.sha256);
    }
    packet.identity?.referenceHashes.forEach((sha, i) => add(`identity-${i + 1}`, this.#workbench.vault.image(packet.identity!.id, sha).bytes, sha));

    const wanted = new Set([...workflow.matchAll(/\{\{image:([a-z0-9-]+)\}\}/g)].map((m) => m[1]!));
    for (const name of wanted) if (!inputs.some((i) => i.slot === name)) throw new AppError("WORKFLOW_INPUT_MISSING", `The workflow asks for a ${name} image that this packet does not have.`, 422);
    for (const input of inputs) if (!wanted.has(input.slot)) warnings.push(`The workflow does not use the ${input.slot} image.`);
    if (!workflow.includes("{{prompt}}")) warnings.push("The workflow does not use the packet prompt.");
    if (/"class_type"\s*:\s*"[^"]*api/i.test(workflow)) warnings.push("The workflow may contain a node that calls a paid online service. Check it before approving.");

    const body: Omit<RenderPlan, "digest"> = {
      schemaVersion: 1, renderer: this.id, packetId, endpoint: this.#origin,
      egress: `${wanted.size} image(s) and the prompt go to ComfyUI at ${this.#origin} on this computer.`,
      cost: "DexPose charges nothing. Local compute is used. Custom nodes in the workflow may have their own costs.",
      inputs: inputs.map((i) => ({ slot: i.slot, placeholder: `{{image:${i.slot}}}`, sha256: i.sha256, byteLength: i.bytes.length, used: wanted.has(i.slot) })),
      workflowSha256: hash(workflow), warnings,
    };
    return { plan: { ...body, digest: hash(canonicalJson(body)) }, inputs: inputs.filter((i) => wanted.has(i.slot)), packet, graph };
  }

  async plan(packetId: string, workflow: string): Promise<RenderPlan> { return (await this.#prepare(packetId, workflow)).plan; }

  async #request(path: string, init: RequestInit = {}, maxBytes = MAX_IMAGE_BYTES * 4): Promise<Uint8Array> {
    let response: Response;
    try { response = await fetch(`${this.#origin}${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(60_000) }); } catch {
      throw new AppError("RENDERER_UNREACHABLE", `ComfyUI is not reachable at ${this.#origin}.`, 502);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!response.ok) throw new AppError("RENDERER_REFUSED", `ComfyUI refused the request (HTTP ${response.status}).`, 502);
    if (bytes.length > maxBytes) throw new AppError("RENDERER_RESPONSE", "ComfyUI sent more data than expected.", 502);
    return bytes;
  }

  async #json(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
    try { return asObject(JSON.parse(new TextDecoder().decode(await this.#request(path, init))), "response"); } catch (error) {
      if (error instanceof AppError && error.code !== "CONTRACT_INVALID") throw error;
      throw new AppError("RENDERER_RESPONSE", "ComfyUI sent a response that could not be read.", 502);
    }
  }

  async submit(packetId: string, workflow: string, approvedDigest: string): Promise<RenderRecord> {
    const { plan, inputs, packet, graph } = await this.#prepare(packetId, workflow);
    if (approvedDigest !== plan.digest) throw new AppError("APPROVAL_REQUIRED", "This exact plan has not been approved. Review the plan and approve its digest.", 403);
    const id = `render-${randomBytes(6).toString("hex")}`;
    const startedAt = new Date().toISOString();

    // Send each image, then read it back and compare. A successful upload is not proof of the right input.
    const names = new Map<string, string>();
    const receipts: InputReceipt[] = [];
    for (const input of inputs) {
      const form = new FormData();
      form.set("image", new Blob([input.bytes as Uint8Array<ArrayBuffer>], { type: input.mediaType }), `dexpose-${input.slot}-${input.sha256.slice(0, 16)}.${input.extension}`);
      form.set("type", "input");
      form.set("overwrite", "true");
      const saved = await this.#json("/upload/image", { method: "POST", body: form });
      const name = String(saved.name ?? ""), subfolder = String(saved.subfolder ?? "");
      const back = await this.#request(`/view?${new URLSearchParams({ filename: name, subfolder, type: "input" })}`);
      const received = hash(back);
      if (received !== input.sha256) throw new AppError("RENDERER_INPUT_MISMATCH", `ComfyUI did not store the ${input.slot} image correctly. Nothing was rendered.`, 502);
      const reference = subfolder ? `${subfolder}/${name}` : name;
      names.set(`{{image:${input.slot}}}`, reference);
      receipts.push({ slot: input.slot, sent: input.sha256, received, rendererName: reference, nodeIds: [] });
    }

    const fill = (value: unknown): unknown => {
      if (typeof value === "string") {
        const image = names.get(value);
        return image ?? value.replaceAll("{{prompt}}", () => packet.prompt).replaceAll("{{negative}}", () => packet.negativeConstraints.join("\n"));
      }
      if (Array.isArray(value)) return value.map(fill);
      if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]));
      return value;
    };
    const filled = fill(graph) as Graph;
    if (JSON.stringify(filled).includes("{{image:")) throw new AppError("WORKFLOW_INVALID", "An image placeholder has to be the whole value of an input.", 422);
    const queued = await this.#json("/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: filled, client_id: id }) });
    const promptId = String(queued.prompt_id ?? "");
    if (!/^[A-Za-z0-9-]{1,80}$/.test(promptId)) throw new AppError("RENDERER_RESPONSE", "ComfyUI did not return a job id.", 502);

    const deadline = Date.now() + this.#timeoutMs;
    let entry: Record<string, unknown> | undefined;
    for (;;) {
      const history = await this.#json(`/history/${promptId}`);
      if (history[promptId] !== undefined) {
        entry = asObject(history[promptId], "history");
        const status = entry.status as { status_str?: string; completed?: boolean } | undefined;
        if (status?.status_str === "error") throw new AppError("RENDER_FAILED", "ComfyUI reported an error while rendering.", 502);
        if (status?.completed !== false) break;
      }
      if (Date.now() > deadline) throw new AppError("RENDER_TIMEOUT", "ComfyUI did not finish in time.", 504);
      await sleep(this.#pollMs);
    }

    // The history entry holds the graph that actually ran. Check our images were in it.
    const ran = Array.isArray(entry.prompt) ? (entry.prompt[2] as Graph | undefined) : undefined;
    for (const receipt of receipts) {
      receipt.nodeIds = Object.entries(ran ?? {}).filter(([, node]) => Object.values(node.inputs ?? {}).includes(receipt.rendererName)).map(([node]) => node);
      if (receipt.nodeIds.length === 0) throw new AppError("RENDERER_INPUT_UNUSED", `ComfyUI did not use the ${receipt.slot} image in the job it ran.`, 502);
    }

    const outputs: RenderRecord["outputs"] = [];
    for (const node of Object.values((entry.outputs ?? {}) as Record<string, { images?: Array<Record<string, unknown>> }>)) {
      for (const image of node.images ?? []) {
        if (image.type !== "output") continue;
        const bytes = await this.#request(`/view?${new URLSearchParams({ filename: String(image.filename), subfolder: String(image.subfolder ?? ""), type: "output" })}`);
        const info = inspectImage(bytes);
        const file = `output-${outputs.length + 1}.${info.extension}`;
        this.#workbench.workspace.write(`renders/${id}/${file}`, bytes);
        outputs.push({ file, sha256: hash(bytes), mediaType: info.mediaType, width: info.width, height: info.height });
      }
    }
    if (outputs.length === 0) throw new AppError("RENDER_EMPTY", "ComfyUI finished without saving an image.", 502);
    const record: RenderRecord = { schemaVersion: 1, id, plan, approvedDigest, startedAt, finishedAt: new Date().toISOString(), receipts, outputs,
      canonical: false, continuityReview: { status: "pending", note: "", reviewedAt: null } };
    this.#workbench.workspace.writeJson(`renders/${id}/record.json`, record);
    return record;
  }
}

/** Records a person's continuity check. The render stays non-canonical either way. */
export function reviewRender(workbench: Workbench, id: string, status: "accepted" | "rejected", note: string): RenderRecord {
  if (!/^render-[0-9a-f]{12}$/.test(id)) throw new AppError("RENDER_NOT_FOUND", "That render could not be found.", 404);
  const record = workbench.workspace.readJson(`renders/${id}/record.json`) as RenderRecord | undefined;
  if (!record) throw new AppError("RENDER_NOT_FOUND", "That render could not be found.", 404);
  const next: RenderRecord = { ...record, canonical: false, continuityReview: { status, note: note.slice(0, 1000), reviewedAt: new Date().toISOString() } };
  workbench.workspace.writeJson(`renders/${id}/record.json`, next);
  return next;
}
