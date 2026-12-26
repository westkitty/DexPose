/** Phase 0 feasibility probe. Sends one fixed generic search and nothing private. */
import { inspectImage, MAX_IMAGE_BYTES } from "../media/image.ts";
import { Egress } from "../net/egress.ts";
import { hash } from "../server/assets.ts";
import { GALLERY_ENDPOINT, GALLERY_HOSTS, GalleryProvider } from "./gallery.ts";

export async function probe() {
  const egress = new Egress({ allowedHosts: GALLERY_HOSTS, isEnabled: () => true });
  const gallery = new GalleryProvider({ egress, isEnabled: () => true, privateTerms: () => ({ names: [], phrases: [] }) });
  const handshake = await gallery.connect();
  const started = performance.now();
  const page = await gallery.search({ query: "standing", role: "pose", view: "front" });
  const searchMs = Math.round(performance.now() - started);
  const pose = page.references[0];
  if (!pose) throw new Error("The search returned no usable pose.");
  const { pair } = await gallery.resolve(pose.id);
  const images = [];
  for (const reference of [pose, pair]) {
    if (!reference?.imageUrl) continue;
    const at = performance.now();
    const response = await egress.request(reference.imageUrl, { maxBytes: MAX_IMAGE_BYTES, timeoutMs: 20_000 });
    const info = inspectImage(response.body, response.headers["content-type"] ?? "missing");
    images.push({ role: reference.role, id: reference.id, view: reference.view, pairId: reference.pairId, url: reference.imageUrl, status: response.status, contentType: info.mediaType,
      width: info.width, height: info.height, bytes: response.body.length, sha256: hash(response.body), ms: Math.round(performance.now() - at),
      licenseStatus: reference.licenseStatus, licenseText: reference.licenseText });
  }
  return { probedAt: new Date().toISOString(), endpoint: GALLERY_ENDPOINT, ...handshake, search: { query: "standing", role: "pose", view: "front", total: page.total, returned: page.references.length, hidden: page.hidden, ms: searchMs }, images };
}
