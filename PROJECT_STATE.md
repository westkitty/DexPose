# Project state — DexPose

Updated 2026-12-26 | Revision 3
Repository: https://github.com/westkitty/DexPose (public)
Owner: westkitty | Default branch: main
Live URL: none. Nothing is deployed.
Authority: [Implementation plan](docs/DEXPOSE_PLAN.md). CONTRIBUTING.md and LICENSE apply.

Protected invariants: private identity assets outside Git; no private upstream queries; read-only approved originals; independent identity and pose roles; no paid generation or deployment without authorization.

## Status

Version 0.1.0 is on `main`, merged in [westkitty/DexPose#1](https://github.com/westkitty/DexPose/pull/1). The static starter has been replaced by the workbench.

| Phase | Status | What remains |
| --- | --- | --- |
| 0 Provider probe | Done, live | — |
| 1 Reference workbench | Done, live | — |
| 2 Identity vault | Done with synthetic characters | Using a real private vault needs the owner's authorization |
| 3 Composition board | Done | — |
| 4 Packet export | Done, live | — |
| 5 Agent integration | Done in Claude Code and Codex | Antigravity has setup notes but no real call yet |
| 6 Renderer adapters | ComfyUI adapter built, tested against a mock | A run against a real ComfyUI. No other renderer has an adapter |
| 7 Dogs and cats | Done with original mannequins | — |
| 8 Release hardening | Checks done, demo built | Deployment needs the owner's authorization |

Details are in the [feature matrix](FEATURE_MATRIX.md) and [evidence](EVIDENCE.md).

## Owner decisions

- Enable GitHub Pages and run the deployment, if the demo should be public.
- Turn on private vulnerability reporting under **Settings → Security**. It is off, so [SECURITY.md](SECURITY.md) describes a fallback.
- Authorize a real character manifest and a real ComfyUI run.
