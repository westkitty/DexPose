import { $, h, options } from "./dom.js";
import { ANATOMY_LABELS, ROLE_LABELS, VIEW_LABELS, app, attempt, changed, closeDialog, confirmDiscard, load, openDialog, picture, refreshState, renderBoard, renderNetwork, save, search, setNetwork, setTab, startNew, toast } from "../app.js";
import { LICENSE_LABELS } from "../lib/contracts/license.js";

const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
const button = (label, onclick, className = "") => h("button", { type: "button", class: className, onclick }, label);

// ------------------------------------------------------------------ identity

export async function identityDialog() {
  const entries = await attempt(() => app.backend.identities());
  if (!entries) return;
  app.identities = entries;
  const choose = (entry) => {
    app.composition.identityId = entry ? entry.id : null;
    app.composition.identityRevision = entry ? entry.identity.approvedRevision : null;
    app.composition.identityLocked = false;
    closeDialog();
    changed();
  };
  const list = entries.map((entry) => h("li", {},
    entry.images[0] ? picture(() => app.backend.identityImage(entry.id, entry.images[0].sha256), "") : h("span", { class: "picture missing" }),
    h("div", {}, h("strong", {}, entry.displayName), h("p", {}, entry.state === "verified"
      ? `${ANATOMY_LABELS[entry.identity.anatomy]}, revision ${entry.identity.approvedRevision}${entry.synthetic ? ", synthetic example" : ""}. Approved by ${entry.approvedBy}, ${when(entry.approvedAt)}.`
      : `Cannot be used: ${entry.problem.message}`)),
    entry.state === "verified" && button(entry.id === app.composition.identityId ? "Selected" : "Select", () => choose(entry), entry.id === app.composition.identityId ? "" : "primary")));
  const parts = [entries.length ? h("ul", { class: "rows" }, list) : h("p", {}, "No characters are in the vault yet.")];
  if (app.composition.identityId) parts.push(button("Use no character", () => choose(null)));
  if (app.backend.mode === "local") {
    const input = h("input", { id: "manifest", autocomplete: "off", spellcheck: "false", placeholder: "/Users/you/characters/name/manifest.json" });
    parts.push(h("form", { class: "stack", onsubmit: (event) => { event.preventDefault(); attempt(async () => {
      const [added] = await app.backend.importIdentity(input.value.trim());
      toast(`${added.displayName} added. All images match their approved checksums.`);
      await identityDialog();
    }, event.submitter); } }, h("label", { for: "manifest" }, "Add an approved manifest"), input,
    h("p", { class: "note" }, "Your images stay where they are. DexPose only reads them, and refuses anything without an approval record."), h("div", { class: "dialog-actions" },
      !entries.some((e) => e.synthetic) && button("Add synthetic examples", (event) => attempt(async () => { await app.backend.importSynthetic(); await identityDialog(); }, event.target)), h("button", { class: "primary" }, "Check and add"))));
  }
  openDialog("Choose a character", parts);
  renderBoard();
}

// ------------------------------------------------------------------ projects and packets

export async function projectsDialog() {
  const [projects, packets] = await Promise.all([attempt(() => app.backend.projects()), attempt(() => app.backend.packets())]);
  if (!projects || !packets) return;
  const open = (id) => attempt(async () => {
    const project = await app.backend.project(id);
    closeDialog();
    load(project.composition, project.revision, project.assessment);
    setTab("board");
  });
  const file = h("input", { type: "file", id: "packet-file", accept: ".zip,application/zip", onchange: (event) => attempt(async () => {
    const [chosen] = event.target.files;
    if (!chosen) return;
    const { composition, assessment } = await app.backend.openPacket(chosen);
    confirmDiscard(() => { closeDialog(); load(composition, 0, assessment, { dirty: true }); setTab("board"); toast("Packet verified and opened as a new composition"); });
  }) });
  openDialog("Open", [
    h("section", {}, h("h3", {}, "Compositions"), projects.length ? h("ul", { class: "rows" }, projects.map((p) => h("li", {}, h("div", {}, h("strong", {}, p.title), h("p", {}, p.damaged ? "This file is damaged. Restore it from a backup." : when(p.updatedAt))),
      !p.damaged && h("button", { type: "button", "aria-label": `Open ${p.title}`, onclick: () => confirmDiscard(() => open(p.id)) }, p.id === app.composition.id ? "Reopen" : "Open")))) : h("p", { class: "note" }, "Nothing saved yet."),
    h("div", { class: "dialog-actions" }, app.revision > 0 && button("Save as a copy", () => { app.composition.id = `comp-${crypto.randomUUID().slice(0, 12)}`; app.composition.title = `${app.composition.title.slice(0, 112)} copy`; $("title").value = app.composition.title; app.revision = 0; closeDialog(); save(); }),
      button("New composition", () => confirmDiscard(() => { closeDialog(); startNew(); setTab("board"); })))),
    h("section", {}, h("h3", {}, "Exported packets"), packets.length ? h("ul", { class: "rows" }, packets.map((p) => h("li", {}, h("div", {}, h("strong", {}, p.title), h("p", {}, p.status === "damaged" ? "Changed or damaged since export" : `${p.canonical ? "Canonical" : "Study"}, ${when(p.exportedAt)}`)),
      p.status === "verified" && h("button", { type: "button", "aria-label": `Download ${p.title}`, onclick: (event) => attempt(() => download(p.id), event.target) }, "Download")))) : h("p", { class: "note" }, "No packets yet."),
    h("div", { class: "stack" }, h("label", { for: "packet-file" }, "Open a packet .zip"), file)),
  ]);
}

async function download(id) {
  const url = URL.createObjectURL(await app.backend.packetZip(id));
  const link = h("a", { href: url, download: `${id}.zip` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function exportDialog() {
  const status = app.assessment?.status;
  if (!status) { toast("Still checking. Try again in a moment.", true); return; }
  if (status === "blocked") {
    setTab("board");
    $("checks").scrollIntoView({ block: "center" });
    toast("Fix the problems listed under the composition first.", true);
    return;
  }
  const include = h("input", { type: "checkbox", id: "include-identity" });
  const go = async (event) => {
    if ((app.dirty || app.revision === 0) && !(await save())) return;
    await attempt(async () => {
      const { id, packet, reused } = await app.backend.export(app.composition.id, { includeIdentityImages: include.checked });
      const embedded = packet.assetManifest.filter((a) => a.assetId), linked = packet.assetManifest.filter((a) => !a.assetId);
      const name = (asset) => (asset.slot === "identity" ? "Character image" : ROLE_LABELS[asset.slot]);
      openDialog(packet.canonical ? "Canonical packet exported" : "Study packet exported", [
        h("p", {}, reused ? "Nothing changed since the last export, so this is the same verified packet." : "Every file was read back and matched its checksum."),
        h("ul", { class: "manifest" }, embedded.map((a) => h("li", {}, h("strong", {}, name(a)), " included")), linked.map((a) => h("li", {}, h("strong", {}, name(a)), a.sourceUrl ? " linked. " : " not included. ", a.reason))),
        h("p", { class: "note" }, "Content digest ", h("code", {}, packet.contentDigest)),
      ], [button("Done", closeDialog), button("Download .zip", (e) => attempt(() => download(id), e.target), "primary")]);
    }, event.target);
  };
  openDialog("Export packet", [
    h("p", {}, app.composition.identityId ? "This packet will be canonical, because the character is approved and verified." : "This packet will be a study, because no approved character is selected."),
    h("p", {}, "It contains the prompt, constraints, credits, checksums and any image whose license allows sharing. Other images are linked."),
    app.composition.identityId && h("label", { class: "check" }, include, "Include the character’s own images. Leave this off if you plan to share the packet."),
  ], [button("Cancel", closeDialog), button(app.dirty || app.revision === 0 ? "Save and export" : "Export", go, "primary")]);
}

// ------------------------------------------------------------------ import

export function importDialog() {
  const field = (id, label, control, hint) => h("div", { class: "field" }, h("label", { for: id }, label), control, hint && h("p", { class: "note" }, hint));
  const pick = (id, entries, value) => { const s = h("select", { id }); options(s, entries, value); return s; };
  const file = h("input", { type: "file", id: "i-file", accept: "image/png,image/jpeg,image/webp", required: true });
  const title = h("input", { id: "i-title", required: true, maxlength: 200 });
  const role = pick("i-role", Object.entries(ROLE_LABELS), "pose");
  const anatomy = pick("i-anatomy", Object.entries(ANATOMY_LABELS), "human"), view = pick("i-view", Object.entries(VIEW_LABELS), "front");
  const license = pick("i-license", Object.entries(LICENSE_LABELS), "unknown");
  const wording = h("input", { id: "i-wording", maxlength: 500 }), credit = h("input", { id: "i-credit", required: true, maxlength: 300 }), source = h("input", { id: "i-source", type: "url", placeholder: "https://" }), tags = h("input", { id: "i-tags", maxlength: 400 });
  const pose = app.assessment?.references.find((r) => r.role === "pose");
  const paired = h("input", { type: "checkbox", id: "i-pair" });
  const pairRow = h("div", { class: "field", hidden: true }, pose ? h("label", { class: "check" }, paired, `Made from the pose on the board: ${pose.title}`) : h("p", { class: "note" }, "To pair this depth map, first put the pose it was made from on the board."));
  role.addEventListener("change", () => { pairRow.hidden = role.value !== "depth"; });
  openDialog("Import an image", h("form", { onsubmit: (event) => { event.preventDefault(); attempt(async () => {
    const added = await app.backend.importReference({ title: title.value.trim(), role: role.value, anatomy: anatomy.value, view: view.value, licenseStatus: license.value, licenseText: wording.value.trim() || null, attribution: credit.value.trim(),
      sourceUrl: source.value.trim() || null, tags: tags.value.split(",").map((t) => t.trim()).filter(Boolean), pairedWith: role.value === "depth" && paired.checked ? pose.id : null }, file.files[0]);
    closeDialog();
    await refreshState();
    $("provider").value = "library";
    $("provider").dispatchEvent(new Event("change"));
    $("role").value = added.role;
    $("role").dispatchEvent(new Event("change"));
    toast(`${added.title} imported`);
  }, event.submitter); } },
  field("i-file", "Image", file, "PNG, JPEG or WebP, up to 15 MB. It is copied into your private workspace."), field("i-title", "Name", title),
  h("div", { class: "field-row" }, field("i-role", "Kind", role), field("i-anatomy", "Anatomy", anatomy), field("i-view", "View", view)), pairRow,
  field("i-credit", "Credit", credit, "Who made it"), h("div", { class: "field-row" }, field("i-license", "Rights", license), field("i-wording", "License wording", wording)),
  field("i-source", "Source link", source), field("i-tags", "Tags, separated by commas", tags),
  h("div", { class: "dialog-actions" }, button("Cancel", closeDialog), h("button", { class: "primary" }, "Import"))));
}

// ------------------------------------------------------------------ privacy

export async function privacyDialog() {
  if (app.backend.mode === "demo") {
    openDialog("About this demo", [h("p", {}, "Everything here is synthetic artwork made for DexPose. The demo has no online search, private vault or agent access, and saves only in this browser."),
      h("p", {}, "Run DexPose on your computer to use your own characters and references. ", h("a", { href: "https://github.com/westkitty/DexPose", rel: "noopener noreferrer" }, "Get it on GitHub"))]);
    return;
  }
  const loaded = await attempt(async () => [await app.backend.state(), await app.backend.activity()]);
  if (!loaded) return;
  const [state, requests] = loaded;
  app.state.settings = state.settings;
  renderNetwork();
  const toggle = (id, label, text, checked, apply) => {
    const input = h("input", { type: "checkbox", id, onchange: async () => { const done = await attempt(async () => { await apply(input.checked); return true; }, input); if (!done) input.checked = !input.checked; } });
    input.checked = checked;
    return h("div", { class: "setting" }, h("label", { class: "check", for: id }, input, label), h("p", { class: "note" }, text));
  };
  const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
  openDialog("Privacy", [
    toggle("net", "Online references", "Sends your search words to ai-pose-gallery.anhao.app and downloads its images. Searches containing names or notes from your vault are stopped before they leave.", state.settings.networkEnabled, async (on) => { await setNetwork(on); if ($("provider").value === "gallery") search(); }),
    toggle("agents", "Agents can read private characters", "Connected agents can always read your study compositions. Turn this on only if you accept that private character details may be sent to the agent’s provider.", state.settings.agentIdentityAccess, async (on) => { app.state.settings = await app.backend.setSettings({ agentIdentityAccess: on }); }),
    h("section", {}, h("h3", {}, "Requests since start"), requests.length ? h("div", { class: "table", tabindex: "0", role: "region", "aria-label": "Requests" }, h("table", {}, h("thead", {}, h("tr", {}, ["Time", "Host", "Path", "Result"].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, requests.slice(0, 30).map((r) => h("tr", {}, h("td", {}, new Date(r.at).toLocaleTimeString()), h("td", {}, r.host), h("td", {}, r.path), h("td", {}, String(r.status))))))) : h("p", { class: "note" }, "Nothing has been sent.")),
    h("p", { class: "note" }, `Workspace: ${state.workspace}. Image cache: ${mb(state.usage.cacheBytes)} of ${mb(state.usage.limit)}.`),
  ]);
}
