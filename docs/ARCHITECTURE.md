# Architecture

One interface runs on two backends. The local service has the vault, the online provider and disk storage. The public demo has synthetic fixtures and runs entirely in the browser.

| Folder | Responsibility | Runs in the browser |
| --- | --- | --- |
| `src/contracts/` | Versioned types, parsing, license classification, canonical JSON | Yes |
| `src/composition/` | Conflict rules and prompt text | Yes |
| `src/export/` | Packets and zip files | Yes |
| `src/media/` | Image type and size checks from bytes | Yes |
| `src/providers/` | Provider contract, local catalog, online gallery, probe | Catalog only |
| `src/net/` | Outbound request guard and private search guard | No |
| `src/vault/` | Approved character manifests | No |
| `src/server/` | HTTP service, workspace, assets, backup, demo build | No |
| `src/mcp/` | Read-only agent tools | No |
| `src/renderers/` | Renderer contract and ComfyUI adapter | No |
| `src/synth/` | Generator for the images in `fixtures/` | No |
| `web/`, `app.js`, `styles.css`, `index.html` | Interface | Yes |

Node runs the TypeScript directly. For the browser, `src/server/browser-modules.ts` removes the types from a fixed list of modules, so both sides run the same rules. There is no bundler.

## Boundaries

| Boundary | Protection | Tests |
| --- | --- | --- |
| Browser to service | Loopback bind, exact Host and Origin, session key in a header, strict content security policy, no CORS | `service.test.ts` |
| Service to internet | One module, off by default, https, exact host allowlist, checked address used for the connection, redirects rechecked, size and time limits | `network.test.ts` |
| Search words | Refused when they contain private names, notes, project titles, paths, addresses or checksums | `network.test.ts` |
| Provider data | Parsed strictly, treated as text, images identified from bytes | `network.test.ts`, `workbench.test.ts` |
| Vault | Approval, revision and checksum rules, no traversal or links, read-only access | `vault.test.ts` |
| Rights | Restriction wording beats a permissive keyword, unknown means link only | `contracts.test.ts`, `packet.test.ts` |
| Agents | Read-only workspace, no port, private characters withheld | `service.test.ts` |
| Renderer | Loopback only, approval tied to the plan digest, inputs read back, output never canonical | `service.test.ts` |

The session key is in the address fragment. Browsers do not send fragments to servers, and the key changes at each start. It does stay in the browser history on this computer.

## Differences from the plan

- Bundled images are in `fixtures/`, not `tests/fixtures/`, because the public demo uses them.
- `Reference` also has `title`, `licenseText`, `pairId`, `poseGroupId` and image addresses. The pair id is how a depth map is matched to its pose and camera.
- `Composition` also has `title` and `identityLocked`. The camera slot holds a view, not a reference.
- `Packet` also has `kind`, `canonical`, `identity`, `exportedAt` and `contentDigest`.
- Metadata is stored as JSON. SQLite was not needed.
- The dog and cat provider uses original generated mannequins, so no outside rights are involved.

## Online gallery

Checked live on 2026-12-25. The full tool schemas, latency and image checksums are in [the probe record](evidence/2026-12-25-gallery-probe.json). Run `npm run probe` to repeat it. The probe sends only the word “standing”.

The gallery marks some sexualised categories as safe, so DexPose filters those by category name. One costume source says “Metadata CC0” but forbids redistributing its images, which is why licenses are classified by their restrictions first.
