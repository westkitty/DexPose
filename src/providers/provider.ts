/** Provider contract. Pure module, shared with the browser. */
import type { Anatomy, ProviderId, Reference, Role, View } from "../contracts/types.ts";

export interface SearchQuery {
  query: string;
  role: Role;
  view?: View | undefined;
  anatomy?: Anatomy | undefined;
  cursor?: string | undefined;
}

export interface SearchPage {
  references: Reference[];
  total: number;
  nextCursor: string | null;
  /** Results removed on this page, by reason, so nothing disappears silently. */
  hidden: { suggestive: number; malformed: number };
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  description: string;
  remote: boolean;
  roles: Role[];
  anatomies: Anatomy[];
}

export interface ProviderHealth { ok: boolean; status: "ready" | "off" | "unavailable"; detail: string; latencyMs?: number }

export interface Resolved {
  reference: Reference;
  /** The same pose from every available camera view, including this one. */
  views: Reference[];
  /** The depth map or pose that belongs to this reference, when there is one. */
  pair: Reference | null;
}

export interface Provider {
  discover(): Promise<ProviderInfo>;
  search(query: SearchQuery): Promise<SearchPage>;
  resolve(id: string): Promise<Resolved>;
  health(): Promise<ProviderHealth>;
}

export const PAGE_SIZE = 20;
