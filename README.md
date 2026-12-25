# Project Template

A framework-neutral starting point for a GitHub project. It pairs an editable static site with issue forms, pull request and release checklists, test automation, and a record of what has been verified.

## Create a repository

1. On the [template repository](https://github.com/westkitty/Project-Template), choose **Use this template → Create a new repository**. Set your project name and visibility, then clone the new repository.
2. Customize the starter using the checklist below.
3. Preview locally and run validation before publishing.

### Customize

- [ ] Replace `<PROJECT_NAME>` and `<PROJECT_PURPOSE>` in the starter HTML (written there as HTML entities). Set its title, theme color, and appropriate next steps.
- [ ] Rewrite this README for your project. Set the repository URL, owner, status, and date in [PROJECT_STATE.md](PROJECT_STATE.md).
- [ ] Set `<SECURITY_CONTACT>` to a private reporting route and define supported versions in [SECURITY.md](SECURITY.md).
- [ ] Review the MIT license, templates, and any tests that need to change with your project. Update the issue chooser’s documentation link if you want it to point to your repository. Keep the existing copyright and license notice with substantial portions of this template.
- [ ] If you publish a site, set the Pages source, verify the deployment, and record its live URL and evidence.
- [ ] If you track work in GitHub Projects, link a board using the setup guide.

## Preview and validate

From the repository root with Python 3 installed:

```sh
python3 -m http.server --bind 127.0.0.1 8000
```

Open <http://127.0.0.1:8000/>. Edit `index.html`, `styles.css`, or `app.js` and reload. The starter has no build step or external runtime dependency.

```sh
python3 -m unittest discover -s tests -v
```

Tests use the Python standard library. If Ruby with its bundled Psych YAML parser is present, the suite also parses the workflow and issue-template YAML. Otherwise it reports that syntax check as skipped. The validation workflow runs on pushes and pull requests.

## Publish to GitHub Pages

In the new repository, go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**. Pages settings are repository-level configuration. A repository created from this template needs its own source selection even though it inherits the workflow.

The deployment workflow uses the repository's configured default branch instead of a hardcoded branch name. Push to that branch or select it in **Actions → Deploy GitHub Pages → Run workflow**. Verify the URL shown in the successful deployment. The [deployment guide](docs/DEPLOYMENT.md) covers the artifact contents, environment, and troubleshooting.

## Documentation

| File | Use |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Acceptance criteria, focused changes, and review |
| [SECURITY.md](SECURITY.md) | Private reporting and supported versions |
| [PROJECT_STATE.md](PROJECT_STATE.md) | Current status, open work, and where to resume |
| [FEATURE_MATRIX.md](FEATURE_MATRIX.md) | Capabilities and verification status |
| [EVIDENCE.md](EVIDENCE.md) | Reproducible validation and deployment records |
| [Deployment](docs/DEPLOYMENT.md) | Pages settings, publishing, and live checks |
| [GitHub Projects](docs/GITHUB_PROJECTS.md) | Board fields, views, and issue workflow |
| [Release checklist](.github/RELEASE_CHECKLIST.md) | Checks before and after publication |
| [MIT license](LICENSE) | License and copyright notice |
