# Release checklist

## Before publication

- [ ] Verify agreed requirements and acceptance criteria.
- [ ] Review the reporting route in [SECURITY.md](../SECURITY.md).
- [ ] From a clean checkout, run `npm ci`, `npm audit`, `npm run check` and `npm run test:e2e`.
- [ ] Run `npm run probe` and compare it with the last [probe record](../docs/evidence/).
- [ ] Back up a workspace and restore it to an empty folder.
- [ ] Verify the changed user journey in a browser at narrow and wide widths, including keyboard access.
- [ ] Review the public artifact and evidence for secrets, personal data, and unintended files.
- [ ] Confirm **Settings → Pages → Source** is **GitHub Actions** if this release uses Pages.

## After publication

- [ ] Verify the Pages build and deploy jobs succeeded for the release commit on the configured default branch.
- [ ] Open the deployment URL, verify the demo and changed behavior, and record the live URL in project state and applicable user docs.
- [ ] Update [project state](../PROJECT_STATE.md), [feature matrix](../FEATURE_MATRIX.md), and [evidence](../EVIDENCE.md) with the result and any outstanding limits.
