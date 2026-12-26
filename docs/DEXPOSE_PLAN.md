# DexPose implementation plan
Date: 2026-12-25 | Status: implemented in version 0.1.0 except where [project state](../PROJECT_STATE.md) lists remaining work

The text below is the original plan. [Architecture](ARCHITECTURE.md#differences-from-the-plan) lists where the build differs.

## Mission
A local-first reference composition workbench for recurring characters, independent of any image generator. Keep identity, anatomy, pose, camera, costume, expression and style in separate typed slots. Produce reproducible reference packets for artists and agents, not automatic canon approvals.

## Baseline and precedent
The repository is a public template-derived static starter, not a functioning pose system. Preserve its tests, MIT notice and contribution workflow. Upstream precedent: [AI Pose Gallery](https://github.com/anhao/ai-pose-gallery-zh), [hosted gallery](https://ai-pose-gallery.anhao.app/), documented remote MCP endpoint https://ai-pose-gallery.anhao.app/mcp. Upstream documents pose/depth, character, costume and portrait search; live tool schemas and availability remain unverified. MIT code licensing does not establish image redistribution rights. Do not mirror the gallery.

## Architecture decisions (proposed)
- Retain static HTML/CSS/JS for public demo using synthetic fixtures only. Private workspace served on loopback by a small TypeScript/Node service using a maintained MCP SDK, pinned after compatibility testing. No public private-data API or automatic Pages deployment of private assets.
- Provider interface: discover(), search(query, category, cursor), resolve(id), health(). Normalize responses; treat remote descriptions as untrusted data, never executable instructions. Remote provider receives only generic search terms, never private identity names, files, paths or canon text. Explicit network indicator and opt-in.
- Local vault: user-selected approved-reference manifest, read-only original files, SHA-256 verification, no automatic approval. Separate cache and exports outside Git. SQLite for metadata only if needed after prototype; start with versioned JSON.
- Browser talks to same-origin local service; bind 127.0.0.1, reject unexpected Host/Origin, require session token for private operations, no permissive CORS. No LAN exposure by default. MacBook browser is initial UI; Big Mac optional compute/storage via separately authorized SSH tunnel. Android access deferred until authenticated transport is proven.
- No generation, paid API, upload, or canon mutation without explicit user action. No credentials in browser storage or repository.

## Data contracts (v1)
Reference: {schemaVersion, id, provider, sourceId, sourceUrl, role, anatomy, view, tags, licenseStatus, attribution, retrievedAt, sha256?, localAssetId?}.
Identity: {id, anatomy, approvalEventId, approvedRevision, referenceHashes[], locks[], forbiddenChanges[]}.
Composition: {id, identityId, identityRevision, slots:{pose,camera,expression,costume,style,depth}, constraints[], conflicts[], createdAt}.
Packet: {schemaVersion, composition, references[], assetManifest[], prompt, negativeConstraints[], provenance[], validation:{status, findings[]}}.
Use enums for role/anatomy/license; unknown rights block redistribution, unknown approval blocks canonical export. Depth must match the selected pose/view. Reject human pose as a quadruped skeleton constraint. Keep private paths out of portable manifests; use relative asset IDs. Verify actual bytes and renderer input receipt separately from URL retrieval.

## Phases and acceptance gates
| Phase | Deliverable | Acceptance |
|---|---|---|
| 0 | Provider feasibility spike | MCP initialize, initialized notification, tools/list, actual search and one image/depth retrieval; record protocol version, exact tool schemas, latency, content type and hash. No private input. If unavailable, fixture/manual import fallback. |
| 1 | Local reference workbench | Search/filter, reference inspector, source/license labels, keyboard navigation, empty/error/offline states; fixture tests and real-provider smoke test. |
| 2 | Identity vault | Import a synthetic approved manifest first; verify revision/hash; reject missing approval, tampered bytes, wrong anatomy and traversal. Real private vault integration only after separate authorization. |
| 3 | Composition board | Assign independent slots, compare camera views, lock identity, flag incompatible depth/anatomy, save/reopen project; no silent role substitution. |
| 4 | Packet export | Export JSON and Markdown plus permitted reference bytes, checksum manifest, exact source links; verify offline reopen and deterministic output apart from declared timestamps. Unknown-rights assets link-only. |
| 5 | Agent integration | Document Codex/Claude Code/Antigravity setup after live discovery; expose local read-only MCP tools for search, composition validation and packet retrieval. Test actual client calls; no private remote exposure. |
| 6 | Renderer adapters | Optional ComfyUI and other provider adapters; explicit cost/egress approval, verify actual image inputs, output provenance and continuity review. No automatic canon promotion. |
| 7 | Quadruped extension | Separate curated dog/cat reference provider with rights and anatomy metadata; no human-pose retargeting by default. |
| 8 | Release hardening | Clean checkout, tests, dependency/license audit, network boundary tests, mobile/desktop accessibility, backup/restore, synthetic public demo. Deployment separately authorized. |

## Proposed source layout
Keep existing starter until phase 1 replaces it deliberately. Add src/providers/, src/contracts/, src/vault/, src/composition/, src/export/, src/server/, tests/fixtures/, docs/ and a local ignored workspace. Pin runtime and lockfile after phase 0. No heavyweight model downloads in MVP.

## Validation
Run existing `python3 -m unittest discover -s tests -v` before changes. Add schema, provider mock, malformed response, timeout, pagination, redirect/SSRF, oversized image, MIME mismatch, path traversal, hash mismatch, approval rejection, anatomy mismatch, export and offline tests. Allowlist HTTPS asset hosts based on verified provider contract; reject private/reserved addresses and revalidate redirects; cap downloads and cache (proposed 250 MiB). Test network egress with synthetic canaries and assert no private data reaches upstream. Browser QA at 320 and 1440 px, keyboard-only and reduced motion. Record exact commit, environment, commands and results in EVIDENCE.md. Never mark fixture-only tests as live integration proof.

## First implementation ticket
Phase 0 only: inspect current repo, verify branch and remote, run baseline tests, implement bounded MCP probe with timeout and sanitized logs, discover tools instead of guessing names, retrieve one permitted reference and matching depth if offered, record evidence and decision. No paid generation or private vault access. Stop on failed handshake and document fallback. Commit focused changes on a topic branch; open PR according to CONTRIBUTING.md. Do not deploy.

## Completion
MVP = phases 0–4 with actual reference retrieval or clearly labeled manual fallback, approved-manifest enforcement, independent composition slots and reproducible export. Phases 5–8 are extensions/release gates, not claims of current capability. Roll back code with a revert; never delete private originals. 
