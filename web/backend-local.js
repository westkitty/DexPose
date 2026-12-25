/** Talks to the loopback service. The session key lives in the address fragment and memory only. */
export class BackendError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const session = new URLSearchParams(location.hash.slice(1)).get("session") ?? "";

async function call(path, init = {}) {
  let response;
  try {
    response = await fetch(`/api/${path}`, { ...init, cache: "no-store", headers: { "x-dexpose-session": session, ...init.headers } });
  } catch {
    throw new BackendError("SERVICE_STOPPED", "The local service is not responding. Check that it is still running in your terminal.");
  }
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  throw new BackendError(body?.error?.code ?? "UNKNOWN", body?.error?.message ?? `The local service returned an error (${response.status}).`);
}
const get = async (path) => (await call(path)).json();
const send = async (method, path, body) => (await call(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const e = encodeURIComponent;

const urls = new Map();
/** Images need the session header, so they load as blobs. Old ones are released. */
async function picture(path) {
  if (!urls.has(path)) {
    const pending = call(path).then((r) => r.blob()).then((blob) => URL.createObjectURL(blob));
    urls.set(path, pending);
    pending.catch(() => urls.delete(path));
    if (urls.size > 400) {
      const [oldest, url] = urls.entries().next().value;
      urls.delete(oldest);
      url.then((u) => URL.revokeObjectURL(u), () => {});
    }
  }
  return urls.get(path);
}

export const local = {
  mode: "local",
  state: () => get("state"),
  setSettings: (change) => send("PUT", "settings", change),
  health: (id) => get(`health/${e(id)}`),
  activity: async () => (await get("activity")).requests,
  search: (query) => get(`search?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`),
  resolve: (id) => get(`references/${e(id)}`),
  image: (id, size) => picture(`references/${e(id)}/image?size=${size}`),
  importReference: async (metadata, file) => (await call("references", { method: "POST", headers: { "content-type": file.type, "x-dexpose-metadata": e(JSON.stringify(metadata)) }, body: file })).json(),
  identities: async () => (await get("identities")).identities,
  importIdentity: async (manifestPath) => (await send("POST", "identities", { manifestPath })).identities,
  importSynthetic: async () => (await send("POST", "identities", { synthetic: true })).identities,
  identityImage: (id, sha) => picture(`identities/${e(id)}/images/${e(sha)}`),
  assess: (composition) => send("POST", "assess", { composition }),
  projects: async () => (await get("projects")).projects,
  project: (id) => get(`projects/${e(id)}`),
  save: (composition, expectedRevision) => send("PUT", `projects/${e(composition.id)}`, { composition, expectedRevision }),
  export: (projectId, choices) => send("POST", "packets", { projectId, ...choices }),
  packets: async () => (await get("packets")).packets,
  packetZip: async (id) => (await call(`packets/${e(id)}/zip`)).blob(),
  openPacket: async (file) => (await call("packets/open", { method: "POST", headers: { "content-type": "application/zip" }, body: file })).json(),
};
