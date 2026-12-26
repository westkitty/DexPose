import { $, h, options, replace } from "./web/dom.js";
import { LICENSE_LABELS } from "./lib/contracts/license.js";
import { emptyComposition } from "./lib/contracts/types.js";
import { SUBSTITUTES } from "./lib/composition/rules.js";
import { identityDialog, importDialog, privacyDialog, projectsDialog, exportDialog } from "./web/dialogs.js";

const mode = document.querySelector('meta[name="dexpose-mode"]').content;

export const ROLE_LABELS = { pose: "Pose", depth: "Depth map", expression: "Expression", costume: "Costume", style: "Style", portrait: "Portrait", "character-sheet": "Character sheet" };
export const VIEW_LABELS = { front: "Front", "three-quarter": "Three-quarter", side: "Side", back: "Back", high: "High angle", low: "Low angle", unspecified: "Not stated" };
export const ANATOMY_LABELS = { human: "Human", canine: "Dog", feline: "Cat", quadruped: "Four-legged", other: "Other", unspecified: "Not stated", "not-applicable": "Any" };
const PICTURE_SLOTS = ["pose", "depth", "expression", "costume", "style"];
const HINTS = { pose: "Body position", depth: "Depth map of the same pose", expression: "Face only", costume: "Clothing only", style: "Rendering only" };

export const app = {
  backend: null, state: null, composition: null, revision: 0, dirty: false, assessment: null, identities: [],
  selected: null, results: [], cursor: null, poseViews: [],
};

const newId = () => `comp-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
const now = () => new Date().toISOString();

// ------------------------------------------------------------------ feedback

let toastTimer;
export function toast(message, isError = false) {
  const box = $("toast");
  box.textContent = message;
  box.classList.toggle("error", isError);
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("show"), isError ? 9000 : 5000);
}

/** Runs an action, disables its button while it works, and reports a failure in plain words. */
export async function attempt(work, button) {
  if (button) button.disabled = true;
  try { return await work(); } catch (error) {
    if (!error.code) console.error(error);
    toast(error.code ? error.message : "Something went wrong. Reload the page and try again.", true);
    return undefined;
  } finally { if (button) button.disabled = false; }
}

export function picture(load, alt, className = "") {
  const image = h("img", { alt, class: className, decoding: "async" });
  const box = h("span", { class: "picture loading" }, image);
  load().then((url) => { image.src = url; return image.decode(); }).then(() => box.classList.remove("loading"), () => {
    box.classList.remove("loading");
    box.classList.add("missing");
    image.replaceWith(h("span", { class: "missing-text" }, "Image unavailable"));
  });
  return box;
}

// ------------------------------------------------------------------ composition

let assessTurn = 0, assessTimer;
export function changed({ later = false } = {}) {
  app.dirty = true;
  renderTitle();
  clearTimeout(assessTimer);
  if (later) assessTimer = setTimeout(assess, 250); else assess();
}

async function assess() {
  const turn = ++assessTurn;
  const result = await attempt(() => app.backend.assess(app.composition));
  if (turn !== assessTurn || !result) return;
  app.assessment = result;
  renderBoard();
}

const referenceOf = (slot) => {
  const value = app.composition.slots[slot];
  return value?.kind === "reference" ? app.assessment?.references.find((r) => r.id === value.referenceId) ?? null : null;
};

export function load(composition, revision, assessment, { dirty = false } = {}) {
  assessTurn++;
  app.composition = structuredClone(composition);
  app.composition.conflicts = [];
  app.revision = revision;
  app.dirty = dirty;
  app.poseViews = [];
  app.assessment = assessment ?? null;
  $("title").value = composition.title;
  $("constraints").value = composition.constraints.join("\n");
  renderTitle();
  renderBoard();
  if (!assessment) assess();
}

export const startNew = () => load(emptyComposition(newId(), "Untitled composition", now()), 0);

export function confirmDiscard(next) {
  if (!app.dirty) return next();
  openDialog("Discard unsaved changes?", h("p", {}, `“${app.composition.title}” has changes that are not saved.`),
    [h("button", { type: "button", onclick: closeDialog }, "Keep editing"), h("button", { type: "button", class: "danger", onclick: () => { closeDialog(); next(); } }, "Discard changes")]);
}

export async function save() {
  if (!app.composition.title.trim()) { toast("Give the composition a name before saving.", true); $("title").focus(); return false; }
  const sent = JSON.stringify(app.composition);
  const saved = await attempt(() => app.backend.save(app.composition, app.revision), $("save"));
  if (!saved) return false;
  app.revision = saved.revision;
  app.dirty = JSON.stringify(app.composition) !== sent;
  renderTitle();
  toast("Saved");
  return true;
}

async function setSlot(slot, value) {
  app.composition.slots[slot] = value;
  if (slot === "pose") app.poseViews = [];
  changed();
  // Fetch the full-size original now, so its checksum is on record before export.
  if (value?.kind === "reference") {
    await attempt(async () => { await app.backend.image(value.referenceId, "full"); });
    if (app.backend.mode === "local") assess();
  }
}

export function assign(reference, slot) {
  if (reference.role === slot) {
    setSlot(slot, { kind: "reference", referenceId: reference.id });
    toast(`${ROLE_LABELS[slot]} set`);
    return;
  }
  openDialog(`Use this ${ROLE_LABELS[reference.role].toLowerCase()} for ${ROLE_LABELS[slot].toLowerCase()}?`,
    h("p", {}, `It was made as a ${ROLE_LABELS[reference.role].toLowerCase()} reference. The packet will record that you chose it as a stand-in.`),
    [h("button", { type: "button", onclick: closeDialog }, "Cancel"), h("button", { type: "button", class: "primary", onclick: () => {
      closeDialog();
      setSlot(slot, { kind: "reference", referenceId: reference.id, acknowledgedRole: reference.role });
    } }, `Use for ${ROLE_LABELS[slot].toLowerCase()}`)]);
}

/** Moves the pose to another camera, and takes a set camera and depth map along with it. */
async function switchView(target) {
  const resolved = await attempt(() => app.backend.resolve(target.id));
  if (!resolved) return;
  const { slots } = app.composition, moved = ["pose"];
  slots.pose = { kind: "reference", referenceId: target.id };
  if (slots.camera) { slots.camera = { kind: "view", view: target.view }; moved.push("camera"); }
  if (slots.depth && resolved.pair) { slots.depth = { kind: "reference", referenceId: resolved.pair.id }; moved.push("depth"); }
  changed();
  toast(`${VIEW_LABELS[target.view]} view set for ${moved.join(", ")}`);
  await attempt(async () => { for (const slot of ["pose", "depth"]) if (slots[slot]?.kind === "reference") await app.backend.image(slots[slot].referenceId, "full"); });
}

async function useMatchingDepth() {
  const pose = referenceOf("pose");
  const resolved = pose && await attempt(() => app.backend.resolve(pose.id));
  if (!resolved) return;
  if (resolved.pair?.role === "depth") assign(resolved.pair, "depth");
  else toast("This pose has no matching depth map.", true);
}

// ------------------------------------------------------------------ board

function renderTitle() {
  $("save-state").textContent = app.dirty ? "Not saved" : app.revision ? "Saved" : "";
  document.title = `${app.dirty ? "• " : ""}${app.composition.title || "Untitled"} · DexPose`;
}

const FIXES = {
  "camera-mismatch": () => { const pose = referenceOf("pose"); return pose && [`Set camera to ${VIEW_LABELS[pose.view].toLowerCase()}`, () => setSlot("camera", { kind: "view", view: pose.view })]; },
  "depth-mismatch": () => ["Use the matching depth map", useMatchingDepth],
  "depth-unpaired": () => ["Use the matching depth map", useMatchingDepth],
  "depth-without-pose": () => ["Remove depth", () => setSlot("depth", null)],
  "identity-none": () => ["Choose a character", () => identityDialog()],
  "identity-missing": () => ["Choose a character", () => identityDialog()],
  "identity-revision-stale": () => ["Choose a character", () => identityDialog()],
};

function slotFindings(slot) { return (app.assessment?.findings ?? []).filter((f) => f.slot === slot); }

function renderSlot(slot) {
  const value = app.composition.slots[slot], reference = referenceOf(slot);
  const problems = slotFindings(slot);
  const level = problems.some((f) => f.severity === "error") ? "error" : problems.some((f) => f.severity === "warning") ? "warning" : "";
  const name = ROLE_LABELS[slot];
  const find = () => { showLibrary(slot); };
  let body;
  if (reference) {
    body = h("button", { type: "button", class: "slot-image", dataset: { key: `slot-${slot}` }, "aria-label": `${name}: ${reference.title}. Show details`, onclick: () => select(reference) },
      picture(() => app.backend.image(reference.id, slot === "pose" || slot === "depth" ? "full" : "thumb"), ""));
  } else if (value?.kind === "text") {
    body = h("p", { class: "slot-text" }, value.text);
  } else if (value) {
    body = h("p", { class: "slot-text" }, app.assessment ? "This reference is no longer available." : "Loading…");
  } else {
    body = h("button", { type: "button", class: "slot-empty", dataset: { key: `slot-${slot}` }, onclick: find }, h("span", {}, `Add ${name.toLowerCase()}`), h("small", {}, HINTS[slot]));
  }
  const actions = h("div", { class: "slot-actions" });
  if (value) {
    if (value.kind === "reference") actions.append(h("button", { type: "button", dataset: { key: `swap-${slot}` }, "aria-label": `Change ${name.toLowerCase()}`, onclick: find }, "Change"));
    if (value.kind === "text") actions.append(h("button", { type: "button", dataset: { key: `edit-${slot}` }, onclick: () => describe(slot) }, "Edit"));
    actions.append(h("button", { type: "button", dataset: { key: `clear-${slot}` }, "aria-label": `Remove ${name.toLowerCase()}`, onclick: () => setSlot(slot, null) }, "Remove"));
  } else if (slot === "depth" && referenceOf("pose")) {
    actions.append(h("button", { type: "button", dataset: { key: "match-depth" }, onclick: useMatchingDepth }, "Use the pose’s depth map"));
  } else if (slot !== "depth") {
    actions.append(h("button", { type: "button", dataset: { key: `edit-${slot}` }, "aria-label": `Describe ${name.toLowerCase()} in words`, onclick: () => describe(slot) }, "Describe in words"));
  }
  return h("article", { class: `slot slot-${slot} ${level}`, "aria-label": name },
    h("header", {}, h("h3", {}, name), level && h("span", { class: `flag ${level}` }, level === "error" ? "Problem" : "Check")),
    body, reference && h("p", { class: "slot-name" }, reference.title), actions);
}

function describe(slot) {
  const current = app.composition.slots[slot];
  const input = h("textarea", { rows: 4, maxlength: 400, id: "describe-text", value: current?.kind === "text" ? current.text : "" });
  const form = h("form", { method: "dialog", onsubmit: (event) => {
    event.preventDefault();
    const text = input.value.trim();
    closeDialog();
    setSlot(slot, text ? { kind: "text", text } : null);
  } }, h("label", { for: "describe-text" }, `${ROLE_LABELS[slot]} in words`), input,
  h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: closeDialog }, "Cancel"), h("button", { class: "primary" }, "Use this text")));
  openDialog(`Describe ${ROLE_LABELS[slot].toLowerCase()}`, form);
}

function renderCamera() {
  const camera = app.composition.slots.camera, pose = referenceOf("pose");
  const views = app.poseViews.filter((v) => v.poseGroupId === pose?.poseGroupId);
  if (pose && views.length === 0) {
    app.backend.resolve(pose.id).then((r) => { if (referenceOf("pose")?.id === pose.id && app.poseViews.length === 0) { app.poseViews = r.views; if (r.views.length) renderBoard(); } }, () => {});
  }
  const select = h("select", { id: "camera", dataset: { key: "camera" }, onchange: (event) => setSlot("camera", event.target.value ? { kind: "view", view: event.target.value } : null) },
    h("option", { value: "" }, "Not set"), Object.entries(VIEW_LABELS).filter(([v]) => v !== "unspecified").map(([value, label]) => h("option", { value }, label)));
  select.value = camera?.view ?? "";
  const flagged = slotFindings("camera").some((f) => f.severity === "error");
  return h("article", { class: `slot slot-camera ${flagged ? "error" : ""}`, "aria-label": "Camera" },
    h("div", { class: "camera-set" }, h("label", { for: "camera" }, "Camera"), select, flagged && h("span", { class: "flag error" }, "Problem")),
    views.length > 1
      ? h("div", { class: "views", role: "group", "aria-label": "Compare this pose from other cameras" }, views.map((view) => h("button", {
        type: "button", dataset: { key: `view-${view.view}` }, "aria-pressed": String(view.id === pose.id), "aria-label": `${VIEW_LABELS[view.view]} view`, onclick: () => view.id !== pose.id && switchView(view) },
      picture(() => app.backend.image(view.id, "thumb"), ""), h("span", {}, VIEW_LABELS[view.view]))))
      : h("p", { class: "note" }, pose ? "Only one camera view is available for this pose." : "Add a pose to compare its camera views."));
}

function renderIdentity() {
  const { identityId, identityLocked, identityRevision } = app.composition;
  const entry = app.identities.find((i) => i.id === identityId);
  const problem = slotFindings("identity").find((f) => f.severity === "error");
  if (!identityId) {
    return h("div", { class: "identity none" }, h("div", {}, h("h3", {}, "No character selected"), h("p", {}, "This will export as a study. Choose an approved character to make a canonical packet.")),
      h("button", { type: "button", dataset: { key: "identity" }, onclick: () => identityDialog() }, "Choose character"));
  }
  const lock = h("input", { type: "checkbox", id: "lock", dataset: { key: "lock" }, onchange: (event) => { app.composition.identityLocked = event.target.checked; changed(); } });
  lock.checked = identityLocked;
  return h("div", { class: `identity ${problem ? "error" : ""}` },
    entry?.images[0] && h("div", { class: "identity-images" }, entry.images.slice(0, 3).map((image) => picture(() => app.backend.identityImage(entry.id, image.sha256), `${entry.displayName}, ${VIEW_LABELS[image.view].toLowerCase()} view`))),
    h("div", { class: "identity-text" }, h("h3", {}, entry?.displayName ?? identityId),
      h("p", {}, problem ? "Not verified" : `Verified, revision ${identityRevision}. ${ANATOMY_LABELS[entry?.identity?.anatomy] ?? ""}${entry?.synthetic ? ", synthetic example" : ""}`),
      entry?.identity?.locks.length > 0 && h("details", {}, h("summary", { dataset: { key: "identity-rules" } }, "Approved rules"),
        h("ul", {}, entry.identity.locks.map((l) => h("li", {}, `Keep: ${l}`)), entry.identity.forbiddenChanges.map((l) => h("li", {}, `Never: ${l}`))))),
    h("div", { class: "identity-actions" }, h("label", { class: "check" }, lock, "Lock character"),
      h("button", { type: "button", disabled: identityLocked, dataset: { key: "identity" }, onclick: () => identityDialog() }, "Change")));
}

function renderChecks() {
  const findings = app.assessment?.findings ?? [];
  const status = app.assessment?.status;
  const heading = !status ? "Checking…" : status === "blocked" ? "Fix these before exporting" : status === "warnings" ? "Ready to export, with notes" : "Ready to export";
  const order = { error: 0, warning: 1, info: 2 }, word = { error: "Problem", warning: "Check", info: "Note" };
  return [h("h3", { id: "checks-title", class: status === "blocked" ? "is-blocked" : "" }, heading),
    findings.length > 0 && h("ul", { class: "findings" }, [...findings].sort((a, b) => order[a.severity] - order[b.severity]).map((f) => {
      const fix = FIXES[f.code]?.();
      return h("li", { class: f.severity }, h("span", { class: `flag ${f.severity}` }, word[f.severity]),
        h("p", {}, f.slot && f.slot !== "identity" ? h("strong", {}, `${f.slot === "camera" ? "Camera" : ROLE_LABELS[f.slot]}: `) : null, f.message),
        fix && h("button", { type: "button", dataset: { key: `fix-${f.code}` }, onclick: fix[1] }, fix[0]));
    }))];
}

export function renderBoard() {
  replace($("identity"), renderIdentity());
  replace($("slots"), renderSlot("pose"), renderSlot("depth"), renderCamera(), ...["expression", "costume", "style"].map(renderSlot));
  replace($("checks"), renderChecks());
  $("prompt").textContent = app.assessment?.prompt ?? "";
  $("export").disabled = false;
}

// ------------------------------------------------------------------ library

let searchTurn = 0, searchTimer;
const provider = () => app.state.providers.find((p) => p.id === $("provider").value);

function fillProviders(selected = $("provider").value) {
  options($("provider"), app.state.providers.map((p) => [p.id, p.remote ? `${p.label} (online)` : p.label]), selected);
  fillFilters();
}

function fillFilters() {
  const p = provider();
  const roles = Object.keys(ROLE_LABELS).filter((role) => p.roles.includes(role));
  options($("role"), roles.length ? roles.map((r) => [r, ROLE_LABELS[r]]) : [["pose", "Pose"]], $("role").value);
  const isPose = ["pose", "depth"].includes($("role").value);
  options($("view"), [["", "Any"], ...["front", "three-quarter", "side", "back", "high", "low"].map((v) => [v, VIEW_LABELS[v]])], isPose ? $("view").value : "");
  $("view").disabled = !isPose;
  const kinds = p.anatomies.filter((a) => a in ANATOMY_LABELS && !["not-applicable", "unspecified"].includes(a));
  options($("anatomy"), [["", "Any"], ...kinds.map((a) => [a, ANATOMY_LABELS[a]])], $("anatomy").value);
  $("anatomy").disabled = kinds.length < 2;
}

function message(title, text, ...actions) { return h("div", { class: "empty" }, h("h3", {}, title), h("p", {}, text), ...actions); }

export async function search({ more = false } = {}) {
  const turn = ++searchTurn, p = provider();
  clearTimeout(searchTimer);
  $("import-image").hidden = p.id !== "library";
  if (!more) { app.results = []; app.cursor = null; $("more").hidden = true; }
  if (p.remote && !app.state.settings.networkEnabled) {
    $("result-note").textContent = "";
    $("results").replaceChildren(message("Online references are off", "Searches here are sent to ai-pose-gallery.anhao.app, and images are downloaded from it and its partner sites. Nothing is sent until you turn this on.",
      h("button", { type: "button", class: "primary", onclick: (event) => attempt(async () => { await setNetwork(true); search(); }, event.target) }, "Turn on online references")));
    return;
  }
  $("result-note").textContent = "Searching…";
  if (!more) $("results").replaceChildren();
  let page;
  try {
    page = await app.backend.search({ provider: p.id, role: $("role").value, q: $("query").value.trim(), view: $("view").value, anatomy: $("anatomy").value, cursor: more ? app.cursor : "" });
  } catch (error) {
    if (turn !== searchTurn) return;
    $("result-note").textContent = "";
    if (more) { toast(error.message, true); return; }
    const title = error.code === "QUERY_PRIVATE" ? "Search not sent" : error.code === "SERVICE_STOPPED" ? "Local service stopped" : p.remote ? "The online gallery is unavailable" : "Search failed";
    $("results").replaceChildren(message(title, error.message, h("button", { type: "button", onclick: () => search() }, "Try again"),
      p.remote && error.code !== "QUERY_PRIVATE" && h("button", { type: "button", onclick: () => { $("provider").value = "synthetic"; fillFilters(); search(); } }, "Use built-in references")));
    return;
  }
  if (turn !== searchTurn) return;
  const first = app.results.length;
  app.results.push(...page.references);
  app.cursor = page.nextCursor;
  $("more").hidden = !page.nextCursor;
  const hidden = [page.hidden.suggestive && `${page.hidden.suggestive} hidden by the content filter`, page.hidden.malformed && `${page.hidden.malformed} unreadable`].filter(Boolean).join(", ");
  $("result-note").textContent = page.total === 0 ? "" : `${page.total.toLocaleString()} found${hidden ? `, ${hidden} on this page` : ""}`;
  if (app.results.length === 0) {
    const empty = p.id === "library" && !$("query").value ? message("Your library is empty", "Import your own images and record what they are for and who made them.")
      : message("No matches", page.nextCursor ? "Nothing on this page can be shown. Load more to continue." : "Try a broader word, or clear the view and anatomy filters.");
    $("results").replaceChildren(empty);
    return;
  }
  let grid = $("results").querySelector(".grid");
  if (!grid) {
    grid = h("div", { class: "grid", role: "group", "aria-label": "Results. Use arrow keys to move, Enter to see details, U to use." });
    grid.addEventListener("keydown", gridKeys);
    $("results").replaceChildren(grid);
  }
  app.results.slice(first).forEach((reference, i) => grid.append(card(reference, first + i === 0)));
  if (more) grid.children[first]?.focus();
}

function card(reference, first) {
  return h("button", { type: "button", class: "card", tabindex: first ? "0" : "-1", dataset: { id: reference.id }, "aria-pressed": String(app.selected?.id === reference.id), onclick: () => select(reference), onfocus: (event) => {
    for (const other of event.currentTarget.parentElement.children) other.tabIndex = -1;
    event.currentTarget.tabIndex = 0;
  } }, picture(() => app.backend.image(reference.id, "thumb"), ""), h("span", { class: "card-title" }, reference.title),
  h("span", { class: `license ${reference.licenseStatus}` }, LICENSE_LABELS[reference.licenseStatus]));
}

function gridKeys(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const cards = [...event.currentTarget.children], at = cards.indexOf(document.activeElement);
  if (at < 0) return;
  const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.split(" ").length;
  const target = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + columns, ArrowUp: at - columns, Home: 0, End: cards.length - 1 }[event.key];
  if (target !== undefined) { event.preventDefault(); cards[target]?.focus(); return; }
  if (event.key.toLowerCase() === "u") {
    event.preventDefault();
    const reference = app.results[at];
    if (PICTURE_SLOTS.includes(reference.role)) assign(reference, reference.role); else { select(reference); toast("Choose which slot to use it for in Details."); }
  }
}

function showLibrary(role) {
  if (!provider().roles.includes(role)) {
    const other = app.state.providers.find((p) => p.roles.includes(role) && !p.remote);
    if (other) $("provider").value = other.id;
  }
  fillFilters();
  $("role").value = role;
  $("query").value = "";
  fillFilters();
  setTab("library");
  $("query").focus();
  search();
}

export async function setNetwork(networkEnabled) {
  app.state.settings = await app.backend.setSettings({ networkEnabled });
  renderNetwork();
}

export function renderNetwork() {
  const on = app.state.settings.networkEnabled;
  $("network-label").textContent = app.backend.mode === "demo" ? "About this demo" : on ? "Online: on" : "Online: off";
  $("open-privacy").classList.toggle("on", on);
}

// ------------------------------------------------------------------ inspector

let selectTurn = 0;
export async function select(reference) {
  const turn = ++selectTurn;
  app.selected = reference;
  for (const c of document.querySelectorAll(".card")) c.setAttribute("aria-pressed", String(c.dataset.id === reference.id));
  setTab("inspector");
  renderDetails(reference, null);
  const resolved = await app.backend.resolve(reference.id).catch(() => null);
  if (turn === selectTurn && resolved) renderDetails(reference, resolved);
}

function renderDetails(reference, resolved) {
  const targets = PICTURE_SLOTS.filter((slot) => reference.role === slot || SUBSTITUTES[slot].includes(reference.role));
  const row = (term, value) => value && [h("dt", {}, term), h("dd", {}, value)];
  const views = resolved?.views.filter((v) => v.id !== reference.id) ?? [];
  replace($("details"),
    picture(() => app.backend.image(reference.id, "full"), reference.title, "large"),
    h("h3", {}, reference.title),
    h("div", { class: "use" }, targets.map((slot) => h("button", { type: "button", class: slot === reference.role ? "primary" : "", dataset: { key: `use-${slot}` }, onclick: () => assign(reference, slot) }, `Use as ${ROLE_LABELS[slot].toLowerCase()}`))),
    views.length > 0 && h("div", { class: "more-views" }, h("h4", {}, "Other views"), h("div", { class: "views" }, views.map((v) => h("button", { type: "button", dataset: { key: `other-${v.view}` }, "aria-label": `${VIEW_LABELS[v.view]} view`, onclick: () => select(v) },
      picture(() => app.backend.image(v.id, "thumb"), ""), h("span", {}, VIEW_LABELS[v.view]))))),
    resolved?.pair && h("button", { type: "button", class: "pair", dataset: { key: "pair" }, onclick: () => select(resolved.pair) }, picture(() => app.backend.image(resolved.pair.id, "thumb"), ""), h("span", {}, resolved.pair.role === "depth" ? "Matching depth map" : "Matching pose")),
    h("dl", {}, row("Rights", h("span", { class: `license ${reference.licenseStatus}` }, LICENSE_LABELS[reference.licenseStatus])), row("License wording", reference.licenseText), row("Credit", reference.attribution),
      row("Kind", ROLE_LABELS[reference.role]), row("View", reference.view !== "unspecified" && VIEW_LABELS[reference.view]), row("Anatomy", ANATOMY_LABELS[reference.anatomy]),
      row("Source", reference.sourceUrl && h("a", { href: reference.sourceUrl, target: "_blank", rel: "noopener noreferrer" }, new URL(reference.sourceUrl).hostname)),
      row("Reference id", h("code", {}, reference.id)), row("SHA-256", reference.sha256 && h("code", {}, reference.sha256))));
}

// ------------------------------------------------------------------ shell

export function openDialog(title, content, actions = []) {
  const dialog = $("dialog");
  dialog.replaceChildren(h("header", {}, h("h2", { id: "dialog-title" }, title), h("button", { type: "button", class: "close", "aria-label": "Close", onclick: closeDialog }, "×")), h("div", { class: "dialog-body" }, content),
    ...(actions.length ? [h("div", { class: "dialog-actions" }, ...actions)] : []));
  if (dialog.open) return;
  const opener = document.activeElement;
  returnTo = opener?.id ? `#${CSS.escape(opener.id)}` : opener?.dataset?.key ? `[data-key="${CSS.escape(opener.dataset.key)}"]` : null;
  dialog.showModal();
}
export function closeDialog() { $("dialog").close(); }

/** The board may have been redrawn behind the dialog, so find the opener again by name. */
let returnTo = null;
function restoreFocus() {
  if (document.activeElement && document.activeElement !== document.body && !$("dialog").contains(document.activeElement)) return;
  if (returnTo) document.querySelector(returnTo)?.focus({ preventScroll: true });
}

export function setTab(tab) {
  document.body.dataset.tab = tab;
  for (const button of document.querySelectorAll(".tabs button")) button.setAttribute("aria-current", String(button.dataset.tab === tab));
}

function wire() {
  $("dialog").addEventListener("close", restoreFocus);
  $("title").addEventListener("input", (event) => { app.composition.title = event.target.value; app.dirty = true; renderTitle(); });
  $("title").addEventListener("change", () => { if (!app.composition.title.trim()) { app.composition.title = "Untitled composition"; $("title").value = app.composition.title; } changed(); });
  $("constraints").addEventListener("input", (event) => {
    app.composition.constraints = event.target.value.split("\n").map((l) => l.trim().slice(0, 300)).filter(Boolean).slice(0, 40);
    changed({ later: true });
  });
  $("search").addEventListener("submit", (event) => { event.preventDefault(); search(); });
  $("provider").addEventListener("change", () => { fillFilters(); search(); });
  for (const id of ["role", "view", "anatomy"]) $(id).addEventListener("change", () => { fillFilters(); search(); });
  // Local sources search as you type. The online gallery waits for Enter, so half-typed words are never sent.
  $("query").addEventListener("input", () => { clearTimeout(searchTimer); if (!provider().remote) searchTimer = setTimeout(() => search(), 200); });
  $("more").addEventListener("click", () => search({ more: true }));
  $("import-image").addEventListener("click", () => importDialog());
  $("save").addEventListener("click", () => save());
  $("open-projects").addEventListener("click", () => projectsDialog());
  $("export").addEventListener("click", () => exportDialog());
  $("open-privacy").addEventListener("click", () => privacyDialog());
  $("copy-prompt").addEventListener("click", () => attempt(async () => {
    try { await navigator.clipboard.writeText($("prompt").textContent); toast("Prompt copied"); } catch { toast("The browser blocked copying. Select the text and copy it yourself.", true); }
  }));
  for (const button of document.querySelectorAll(".tabs button")) button.addEventListener("click", () => { setTab(button.dataset.tab); scrollTo(0, 0); });
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); if (!$("dialog").open) save(); }
    if (event.key === "/" && !event.metaKey && !event.ctrlKey && !$("dialog").open && !event.target.closest("input, textarea, select")) { event.preventDefault(); setTab("library"); $("query").focus(); }
  });
  addEventListener("beforeunload", (event) => { if (app.dirty) event.preventDefault(); });
}

export async function refreshState() { app.state = await app.backend.state(); fillProviders(); renderNetwork(); }

async function start() {
  try {
    app.backend = mode === "local" ? (await import("./web/backend-local.js")).local : (await import("./web/backend-demo.js")).demo;
    app.state = await app.backend.state();
    app.identities = await app.backend.identities();
  } catch (error) {
    document.querySelector(".bar-actions").hidden = true;
    document.querySelector(".bar-title").hidden = true;
    document.querySelector(".tabs").hidden = true;
    document.querySelector(".skip-link").remove();
    $("workbench").replaceChildren(h("div", { class: "blocked" }, h("h2", {}, error.code === "SESSION_REQUIRED" ? "Open DexPose from your terminal" : "DexPose could not start"),
      h("p", {}, error.code === "SESSION_REQUIRED" ? "This page needs the private address that is printed when DexPose starts. Copy the full address, including the part after the # sign." : error.message)));
    return;
  }
  $("demo-note").hidden = app.backend.mode !== "demo";
  wire();
  setTab("board");
  replace($("details"), h("p", { class: "note" }, "Select a reference to see it larger, check its rights and use it."));
  fillProviders("synthetic");
  $("role").value = "pose";
  fillFilters();
  renderNetwork();
  startNew();
  search();
  document.body.classList.add("ready");
}

start();
