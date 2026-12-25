# Feature matrix

**Verified** means there is recorded evidence at the stated scope. **Partial** means part of the scope is untested. **Setup required** needs a repository setting. **Not done** has no evidence.

| Capability | Status | Scope of verification |
| --- | --- | --- |
| Online gallery search, images and depth maps | Verified | Live on 2026-12-25, plus mock failure tests |
| Workbench on wide and narrow screens | Verified | Chrome at 320, 390, 768 and 1440 px, keyboard only, reduced motion, axe |
| Safari, Firefox, real phones and screen readers | Not done | |
| Character approval, revision and checksum rules | Verified | Synthetic characters only |
| Real private vault | Not done | Needs authorization |
| Independent slots and conflict rules | Verified | Unit and browser tests |
| Save, reopen and concurrent edits | Verified | Unit and browser tests |
| Packet export, offline check and reopen | Verified | Tests and one packet with live references |
| Private words kept out of searches | Verified | Synthetic canaries. Reworded private ideas are not detected |
| Agent tools in Claude Code and Codex | Verified | Real client calls with synthetic data |
| Agent tools in Antigravity | Not done | Setup notes only |
| ComfyUI adapter | Partial | Mock server only |
| Dog and cat references | Verified | Original generated mannequins |
| Backup and restore | Verified | Automated tests |
| Synthetic public demo | Verified | Served locally under a sub-path |
| Pages deployment | Setup required | Pages is off. The workflow starts only by hand |
| Automated validation | Verified | See the checks on the pull request |
| Issue forms and pull request guidance | Ready | From the template |
| Project board | Setup required | See [GitHub Projects](docs/GITHUB_PROJECTS.md) |
