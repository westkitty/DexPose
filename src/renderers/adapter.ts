/** Renderer contract. A render is always a draft: no adapter can approve or promote one. */
export interface RenderInput { slot: string; placeholder: string; sha256: string; byteLength: number; used: boolean }

export interface RenderPlan {
  schemaVersion: 1;
  renderer: string;
  packetId: string;
  endpoint: string;
  /** Plain statements the person approves. */
  egress: string;
  cost: string;
  inputs: RenderInput[];
  workflowSha256: string;
  warnings: string[];
  /** Approval is given to this exact digest. Any change to the plan needs a new approval. */
  digest: string;
}

export interface InputReceipt { slot: string; sent: string; received: string; rendererName: string; nodeIds: string[] }

export interface RenderRecord {
  schemaVersion: 1;
  id: string;
  plan: RenderPlan;
  approvedDigest: string;
  startedAt: string;
  finishedAt: string;
  receipts: InputReceipt[];
  outputs: Array<{ file: string; sha256: string; mediaType: string; width: number; height: number }>;
  canonical: false;
  continuityReview: { status: "pending" | "accepted" | "rejected"; note: string; reviewedAt: string | null };
}

export interface RendererAdapter {
  readonly id: string;
  plan(packetId: string, workflow: string): Promise<RenderPlan>;
  submit(packetId: string, workflow: string, approvedDigest: string): Promise<RenderRecord>;
}
