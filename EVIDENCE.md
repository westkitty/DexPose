# Evidence

Add a record when you verify a change. Capture the exact commit and target environment. Use **PASS**, **FAIL**, **BLOCKED**, or **NOT RUN**, and state the scope of each result.

| Field | What to record |
| --- | --- |
| Date | Calendar date and time zone |
| Change | Issue, pull request, commit or release, and the behavior verified |
| Environment | OS, runtime and browser versions, URL or fixture when relevant |
| Commands | Exact commands and the working directory, or reproducible UI steps |
| Result | Outcome and checks covered |
| Artifact | Actions run, deployment URL, log, screenshot, or other reviewable evidence |
| Known limitations | Checks outside the scope, unresolved failures, and dependencies |

## Initial template evidence

| Field | Initial record |
| --- | --- |
| Date | 2026-12-09 (America/Detroit) |
| Change | Static starter, GitHub workflows, tests, and project guides in the commit introducing this record |
| Environment | macOS 27.2.1, Python 3.13 and 3.15, Ruby/Psych 5.3.1, Node 26, Chrome 158, actionlint 1.7.11 |
| Commands | `python3 -m unittest discover -s tests -v`, `actionlint`, and `node --check app.js` from the repository root. Serve the four staged site files under a repository subpath, then load the page and use Tab and Space to reach and check a setup item. |
| Result | PASS locally. Eight tests passed with YAML parsing enabled. Both workflows passed actionlint. At 320 and 1440 pixels Chrome loaded the page and local assets, honored the motion preference, fit the viewport, and updated the checklist through keyboard input. |
| Artifact | Starter files and tests in this commit. GitHub stores the hosted workflow runs and Pages deployment history. |
| Known limitations | This local record covers a Chrome run with emulated viewport sizes. Capture hosted and project-board verification for each repository separately. |

A repository created from this template starts with its own unverified configuration. Record the first validation run, browser preview, and any live deployment for that repository using the fields above.

## Local reference workbench, version 0.1.0

| Field | Record |
| --- | --- |
| Date | 2026-12-25 (America/Detroit) |
| Change | Phases 0–8 of the [plan](docs/DEXPOSE_PLAN.md), at commit `a2c5e4e4cb7d8edeb18e21ee3f1bdb0c310fca07` |
| Environment | macOS 27.2.1 arm64, Node 26.13.0, Python 3.15.2, Chrome 159.0.8154.113 |

| Check | Command or steps | Result |
| --- | --- | --- |
| Baseline before changes | `python3 -m unittest discover -s tests -v` | PASS, 8 tests |
| Clean checkout | `git clone`, `npm ci --ignore-scripts`, then the next four rows in the clone | PASS |
| Types, unit and repository tests | `npm run check` | PASS, 64 Node tests and 9 Python tests |
| Browser tests | `npm run test:e2e` | PASS, 10 tests: full journey, keyboard only, 320, 390, 768 and 1440 px, reduced motion, axe WCAG 2.2 AA rules |
| Dependencies | `npm audit`, `tests/node/dependencies.test.ts` | PASS, 0 known vulnerabilities. Runtime packages are MIT, ISC or BSD. axe-core is MPL-2.0 and used only in tests |
| Public demo | `npm run build:demo` | PASS, 181 files. Tested under a sub-path with no requests to other hosts |
| Secrets | `gitleaks protect --staged` | PASS, no leaks found |
| **Live** gallery probe | `npm run probe` | PASS. Handshake, 8 tool schemas, a search, one pose and its depth map. [Record](docs/evidence/2026-12-25-gallery-probe.json) |
| **Live** gallery in the workbench | Searched “standing”, “wolf cut” and “denim jacket”, then exported a packet | PASS. Restricted images were linked and the CC0 portrait was included. `shasum -a 256 -c` and `verify-packet` passed |
| **Live** agent clients | Claude Code 2.1.352 and codex-cli 0.165.0 called the tools on a synthetic workspace | PASS. Both returned the same reference and packet digest |
| Agent client: Antigravity | Installed, but needs a change to its global settings | NOT RUN |
| ComfyUI adapter | Mock server in `tests/node/service.test.ts` | PASS against the mock only. NOT RUN against a real ComfyUI |
| Real private characters | Needs the owner's authorization | NOT RUN |
| Safari, Firefox, phones, screen readers | — | NOT RUN |
| Pages deployment | Needs the owner's authorization. Pages is off, and the two earlier automatic runs on `main` failed for that reason | NOT RUN |

Defects found by these checks and fixed before the commit: a private name split by a space passed the search guard, packet export ignored the read-only mode for agents, a full cache deleted files before refusing a new one, and keyboard focus was lost after closing a dialog.

Hosted results are in the checks on the pull request.
