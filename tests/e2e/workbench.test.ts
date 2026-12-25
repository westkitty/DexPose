import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { TestContext } from "node:test";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import { buildDemo } from "../../src/server/build-demo.ts";
import { startServer } from "../../src/server/http.ts";
import { REPO_ROOT } from "../../src/server/workbench.ts";
import { fixture, listen, mockGallery, poseItem, privateIdentity, temp, workbench } from "../node/helpers.ts";

const AXE = fs.readFileSync(path.join(REPO_ROOT, "node_modules/axe-core/axe.min.js"), "utf8");
const SHOTS = process.env.DEXPOSE_SHOTS;
let browser: Browser;
before(async () => { browser = await chromium.launch({ channel: "chrome" }); });
after(async () => { await browser.close(); });

interface Options { width?: number; height?: number; gallery?: Parameters<typeof mockGallery>[1]; demo?: boolean }
async function open(t: TestContext, o: Options = {}) {
  const gallery = await mockGallery(t, o.gallery), w = workbench(t, gallery.options);
  let url: string;
  if (o.demo) {
    // Served under a sub-path, as GitHub Pages does.
    const out = path.join(temp(t), "demo");
    buildDemo(out);
    const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
    url = `${await listen(t, (request, response) => {
      const name = new URL(request.url!, "http://x").pathname.replace(/^\/DexPose\//, "") || "index.html", file = path.join(out, name);
      if (!request.url!.startsWith("/DexPose/") || !fs.existsSync(file)) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
    })}/DexPose/`;
  } else {
    const server = await startServer(w, 0);
    t.after(() => server.close());
    url = server.url;
  }
  const context = await browser.newContext({ viewport: { width: o.width ?? 1440, height: o.height ?? 900 }, acceptDownloads: true, reducedMotion: "reduce" });
  t.after(() => context.close());
  const page = await context.newPage(), problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/status of (4|5)\d\d/.test(m.text())) problems.push(m.text()); });
  await page.goto(url);
  await page.waitForSelector("body.ready");
  return { page, problems, w, gallery, url, context };
}

const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };

async function accessible(page: Page, where: string) {
  await page.evaluate(AXE);
  const violations = await page.evaluate(async () => (await (globalThis as any).axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] })).violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target.join(" ")).slice(0, 3).join(", ")}`));
  assert.deepEqual(violations, [], where);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, `${where} scrolls sideways`);
}

test("full journey on a wide screen: compose, resolve a conflict, save, export, reopen", async (t) => {
  const { page, problems, w } = await open(t);
  await accessible(page, "start");
  await shot(page, "wide-start");
  await page.getByRole("button", { name: "Choose character" }).click();
  await page.getByRole("button", { name: "Add synthetic examples" }).click();
  await accessible(page, "characters");
  await page.getByRole("listitem").filter({ hasText: "Tamsin Quill" }).getByRole("button", { name: "Select" }).click();
  await page.fill("#query", "contrapposto");
  await page.locator(".card", { hasText: "hand on hip (three-quarter)" }).click();
  await page.getByRole("button", { name: "Use as pose" }).click();
  await page.getByRole("button", { name: "Use the pose’s depth map" }).click();
  await page.locator("#camera").selectOption("side");
  await page.getByText("The camera is set to side but the pose was rendered from three-quarter.").waitFor();
  await page.getByRole("button", { name: "Export packet" }).click();
  await page.getByText("Fix the problems listed").waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 0, "a blocked composition cannot be exported");
  await accessible(page, "conflict");
  await shot(page, "wide-conflict");
  await page.getByRole("button", { name: "Set camera to three-quarter" }).click();
  await page.getByRole("group", { name: /Compare this pose/ }).getByRole("button", { name: "Low angle view" }).click();
  await page.getByText("Low angle view set for pose, camera, depth").waitFor();
  await page.getByRole("heading", { name: "Ready to export", exact: true }).waitFor();
  await page.getByLabel("Constraints, one per line").fill("Keep both feet on the ground\nadd a beard");
  await page.getByText("rules forbid this change").waitFor();
  await page.getByLabel("Constraints, one per line").fill("Keep both feet on the ground");
  await page.getByRole("heading", { name: "Ready to export", exact: true }).waitFor();
  await page.getByLabel("Composition name").fill("Quill on the steps");
  await page.getByRole("button", { name: "Export packet" }).click();
  await page.getByRole("button", { name: "Save and export" }).click();
  await page.getByRole("heading", { name: "Canonical packet exported" }).waitFor();
  await accessible(page, "exported");
  await shot(page, "wide-exported");
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .zip" }).click();
  const zip = await (await waiting).path();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByLabel("Open a packet .zip").setInputFiles(zip);
  await page.getByText("Packet verified and opened").waitFor();
  assert.equal(await page.getByLabel("Composition name").inputValue(), "Quill on the steps");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#save-state", { hasText: /^Saved$/ }).waitFor();
  assert.equal(w.projects().length, 2);
  assert.deepEqual(problems, []);
});

test("keyboard only: search, move through results, assign, open and close a dialog", async (t) => {
  const { page, problems } = await open(t);
  const key = (name: string) => page.keyboard.press(name);
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? "");
  await key("Tab");
  assert.match(await focused(), /Skip to composition/);
  await page.locator(".card").first().waitFor();
  await key("/");
  await page.keyboard.type("sit");
  await page.getByText("5 found").waitFor();
  await page.locator(".card").first().waitFor();
  for (let i = 0; i < 5 && !(await page.evaluate(() => document.activeElement?.classList.contains("card"))); i++) await key("Tab");
  assert.match(await focused(), /\(front\)/);
  await key("ArrowRight");
  await key("ArrowDown");
  assert.match(await focused(), /high angle/);
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
  assert.notEqual(outline, "none", "focus is visible");
  await key("u");
  await page.getByRole("button", { name: /^Pose: Seated/ }).waitFor();
  assert.match(await focused(), /high angle/, "assigning keeps your place");
  await key("Enter");
  await page.getByRole("button", { name: "Use as pose" }).waitFor();
  await page.getByRole("button", { name: "Choose character" }).focus();
  await key("Enter");
  await page.locator("dialog[open]").waitFor();
  await key("Escape");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await page.waitForFunction(() => document.activeElement?.textContent === "Choose character", null, { timeout: 2000 });
  assert.deepEqual(problems, []);
});

for (const width of [320, 390, 768]) {
  test(`narrow screen at ${width}px: every section fits, and a study can be exported`, async (t) => {
    const { page, problems } = await open(t, { width, height: 760 });
    await accessible(page, "composition");
    await page.getByRole("button", { name: /^Add pose/ }).click();
    await page.locator(".card").first().waitFor();
    await accessible(page, "references");
    await shot(page, `narrow-${width}-references`);
    await page.locator(".card").first().click();
    await page.getByRole("button", { name: "Use as pose" }).waitFor();
    await accessible(page, "details");
    await page.getByRole("button", { name: "Use as pose" }).click();
    await page.getByRole("button", { name: "Composition", exact: true }).click();
    await page.getByRole("button", { name: "Use the pose’s depth map" }).click();
    await page.getByRole("button", { name: /^Depth map: / }).waitFor();
    await accessible(page, "filled composition");
    await shot(page, `narrow-${width}-composition`);
    await page.getByRole("button", { name: "Export packet" }).click();
    await accessible(page, "export dialog");
    await page.getByRole("button", { name: "Save and export" }).click();
    await page.getByRole("heading", { name: "Study packet exported" }).waitFor();
    await accessible(page, "export result");
    if (width < 700) {
      const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, select")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 24).length);
      assert.equal(small, 0, "touch targets are large enough");
    }
    assert.deepEqual(problems, []);
  });
}

test("online references: off by default, opt-in, private words stopped, failure recoverable", async (t) => {
  let broken = false;
  const { page, w, gallery, problems } = await open(t, { gallery: { search: (_a, o) => (broken ? "garbage" : { total_matched: 2, items: [poseItem(o), poseItem(o, "x_side", { category: "性感・大胆系" })] }) } });
  w.vault.import(privateIdentity(temp(t)));
  await page.getByLabel("Source").selectOption("gallery");
  await page.getByRole("heading", { name: "Online references are off" }).waitFor();
  await shot(page, "wide-network-off");
  assert.equal(gallery.received.length, 0);
  await page.getByRole("button", { name: "Turn on online references" }).click();
  await page.getByText("2 found, 1 hidden by the content filter on this page").waitFor();
  assert.match(await page.locator("#open-privacy").innerText(), /Online: on/);
  const count = gallery.received.length;
  await page.fill("#query", "Zephyrine");
  await page.waitForTimeout(400);
  assert.equal(gallery.received.length, count, "typing alone sends nothing");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Search not sent" }).waitFor();
  assert.equal(gallery.received.length, count);
  await page.fill("#query", "standing");
  await page.keyboard.press("Enter");
  await page.locator(".card").click();
  await page.getByRole("button", { name: "Use as pose" }).click();
  await page.getByText("reference-only, so the packet will link").waitFor();
  broken = true;
  await page.fill("#query", "sitting");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "The online gallery is unavailable" }).waitFor();
  await accessible(page, "gallery failure");
  await page.getByRole("button", { name: "Use built-in references" }).click();
  await page.locator(".card").first().waitFor();
  await page.locator("#open-privacy").click();
  await page.getByRole("heading", { name: "Requests since start" }).waitFor();
  await accessible(page, "privacy");
  await shot(page, "wide-privacy");
  await page.getByLabel("Online references").uncheck();
  await page.waitForFunction(() => document.querySelector("#network-label")!.textContent === "Online: off");
  assert.equal(w.workspace.settings().networkEnabled, false);
  assert.deepEqual(problems, []);
});

test("hostile text from a provider is shown as text", async (t) => {
  const { page, w, problems } = await open(t, { gallery: { search: (_a, o) => ({ total_matched: 1, items: [poseItem(o, "x_front", { name_en: "<img src=x onerror=window.pwned=1>", license: "<script>window.pwned=1</script>" })] }), detail: (_a, o) => poseItem(o, "x_front") } });
  w.workspace.updateSettings({ networkEnabled: true });
  await page.reload();
  await page.waitForSelector("body.ready");
  await page.getByLabel("Source").selectOption("gallery");
  await page.locator(".card").click();
  await page.getByText("<script>window.pwned=1</script>").waitFor();
  assert.equal(await page.evaluate(() => (window as any).pwned), undefined);
  assert.deepEqual(problems, []);
});

test("import an image, then confirm a stand-in before it fills another slot", async (t) => {
  const { page, problems } = await open(t);
  await page.getByLabel("Source").selectOption("library");
  await page.getByRole("heading", { name: "Your library is empty" }).waitFor();
  await page.getByRole("button", { name: "Import an image" }).click();
  await accessible(page, "import");
  await shot(page, "wide-import");
  await page.locator("#i-file").setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("<svg/>") });
  await page.locator("#i-title").fill("My portrait");
  await page.locator("#i-credit").fill("Me");
  await page.locator("#i-role").selectOption("portrait");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByText("not a readable PNG, JPEG or WebP").waitFor();
  await page.locator("#i-file").setInputFiles({ name: "ok.png", mimeType: "image/png", buffer: Buffer.from(fixture("images/expression-joy.png")) });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.locator(".card", { hasText: "My portrait" }).click();
  await page.getByRole("button", { name: "Use as expression" }).click();
  await page.getByRole("heading", { name: "Use this portrait for expression?" }).waitFor();
  await page.getByRole("button", { name: "Use for expression" }).click();
  await page.getByText("standing in for expression, as you confirmed").waitFor();
  assert.deepEqual(problems, []);
});

test("unsaved work, a missing session and a stopped service are explained", async (t) => {
  const { page, url, context } = await open(t);
  await page.locator(".card").first().click();
  await page.getByRole("button", { name: "Use as pose" }).click();
  await page.locator("#save-state", { hasText: "Not saved" }).waitFor();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("button", { name: "New composition" }).click();
  await page.getByRole("heading", { name: "Discard unsaved changes?" }).waitFor();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await page.getByRole("button", { name: /^Pose: / }).waitFor();
  const stranger = await context.newPage();
  await stranger.goto(url.split("#")[0]!);
  await stranger.getByRole("heading", { name: "Open DexPose from your terminal" }).waitFor();
  await accessible(stranger, "no session");
  await page.route("**/api/**", (route) => route.abort());
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("The local service is not responding").waitFor();
  assert.match(await page.locator("#save-state").innerText(), /Not saved/);
});

test("public demo: works under a sub-path, contacts nobody else, saves and exports", async (t) => {
  const { page, problems, url } = await open(t, { demo: true });
  const others: string[] = [];
  page.on("request", (r) => { if (!r.url().startsWith(url) && !r.url().startsWith("blob:")) others.push(r.url()); });
  await accessible(page, "demo");
  await page.getByText("Public demo with synthetic references").waitFor();
  assert.deepEqual(await page.locator("#provider option").allTextContents(), ["Synthetic studio", "Dogs and cats"]);
  await page.getByLabel("Source").selectOption("quadruped");
  await page.locator(".card", { hasText: "Dog, sitting (front)" }).click();
  await page.getByRole("button", { name: "Use as pose" }).click();
  await page.getByRole("button", { name: "Choose character" }).click();
  await page.getByRole("listitem").filter({ hasText: "Tamsin Quill" }).getByRole("button", { name: "Select" }).click();
  await page.getByText("A canine pose cannot constrain a human character.").waitFor();
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("listitem").filter({ hasText: "Bramblewick" }).getByRole("button", { name: "Select" }).click();
  await page.getByRole("heading", { name: "Ready to export", exact: true }).waitFor();
  await shot(page, "wide-demo");
  await page.getByRole("button", { name: "Export packet" }).click();
  await page.getByRole("button", { name: "Save and export" }).click();
  await page.getByRole("heading", { name: "Canonical packet exported" }).waitFor();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .zip" }).click();
  assert.ok(fs.statSync((await (await waiting).path())!).size > 1000);
  await page.reload();
  await page.waitForSelector("body.ready");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("button", { name: "Open Untitled composition" }).click();
  await page.getByRole("button", { name: /^Pose: Dog, sitting/ }).waitFor();
  assert.deepEqual([others, problems], [[], []]);
});
