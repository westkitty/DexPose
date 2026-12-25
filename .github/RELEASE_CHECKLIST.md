# Release checklist

## Before publication

- [ ] Verify agreed requirements and acceptance criteria.
- [ ] Review project placeholders, including the starter content and security contact.
- [ ] Run `python3 -m unittest discover -s tests -v` and the project-specific release checks.
- [ ] Verify the changed user journey in a browser at narrow and wide widths, including keyboard access.
- [ ] Review the public artifact and evidence for secrets, personal data, and unintended files.
- [ ] Confirm **Settings → Pages → Source** is **GitHub Actions** if this release uses Pages.

## After publication

- [ ] Verify the Pages build and deploy jobs succeeded for the release commit on the configured default branch.
- [ ] Open the deployment URL, verify the starter assets and changed behavior, and record the live URL in project state and applicable user docs.
- [ ] Update [project state](../PROJECT_STATE.md), [feature matrix](../FEATURE_MATRIX.md), and [evidence](../EVIDENCE.md) with the result and any outstanding limits.
