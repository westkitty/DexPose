/** Search over a fixed local list of references. Pure module, shared with the browser. */
import { AppError } from "../contracts/errors.ts";
import type { Anatomy, ProviderId, Reference, Role } from "../contracts/types.ts";
import { compareAnatomy } from "../composition/rules.ts";
import { PAGE_SIZE } from "./provider.ts";
import type { Provider, ProviderHealth, ProviderInfo, Resolved, SearchPage, SearchQuery } from "./provider.ts";

export const LOCAL_PROVIDERS: Record<"synthetic" | "quadruped" | "library", { label: string; description: string }> = {
  synthetic: { label: "Synthetic studio", description: "Built-in human mannequins with exact depth maps, plus expression, costume and style plates." },
  quadruped: { label: "Dogs and cats", description: "Built-in dog and cat mannequins with their own skeletons and exact depth maps." },
  library: { label: "My library", description: "Images you imported on this computer." },
};

const fold = (text: string) => text.normalize("NFKC").toLowerCase();

export function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  if (!/^\d{1,6}$/.test(cursor)) throw new AppError("CURSOR_INVALID", "The page marker is not valid.", 400);
  return Number(cursor);
}

export class CatalogProvider implements Provider {
  readonly #id: "synthetic" | "quadruped" | "library";
  readonly #list: () => readonly Reference[];

  constructor(id: "synthetic" | "quadruped" | "library", list: () => readonly Reference[]) {
    this.#id = id;
    this.#list = list;
  }

  #all(): Reference[] { return this.#list().filter((r) => r.provider === (this.#id satisfies ProviderId)); }

  async discover(): Promise<ProviderInfo> {
    const all = this.#all();
    return { id: this.#id, ...LOCAL_PROVIDERS[this.#id], remote: false,
      roles: [...new Set<Role>(all.map((r) => r.role))], anatomies: [...new Set<Anatomy>(all.map((r) => r.anatomy))] };
  }

  async search(query: SearchQuery): Promise<SearchPage> {
    const terms = fold(query.query).split(/\s+/).filter(Boolean);
    const matches = this.#all().filter((r) => {
      if (r.role !== query.role) return false;
      if (query.view && r.view !== query.view) return false;
      if (query.anatomy && !["match", "species-differs"].includes(compareAnatomy(query.anatomy, r.anatomy)) && r.anatomy !== "not-applicable") return false;
      const text = fold([r.title, r.view, r.anatomy, ...r.tags].join(" "));
      return terms.every((term) => text.includes(term));
    });
    const start = parseCursor(query.cursor);
    return { references: matches.slice(start, start + PAGE_SIZE), total: matches.length,
      nextCursor: start + PAGE_SIZE < matches.length ? String(start + PAGE_SIZE) : null, hidden: { suggestive: 0, malformed: 0 } };
  }

  async resolve(id: string): Promise<Resolved> {
    const all = this.#all();
    const reference = all.find((r) => r.id === id);
    if (!reference) throw new AppError("REFERENCE_NOT_FOUND", "That reference could not be found.", 404);
    return {
      reference,
      views: reference.poseGroupId ? all.filter((r) => r.poseGroupId === reference.poseGroupId && r.role === reference.role) : [reference],
      pair: reference.pairId ? all.find((r) => r.pairId === reference.pairId && r.role !== reference.role) ?? null : null,
    };
  }

  async health(): Promise<ProviderHealth> {
    const count = this.#all().length;
    return { ok: true, status: "ready", detail: `${count} ${count === 1 ? "reference" : "references"} on this computer` };
  }
}
