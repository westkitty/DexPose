# Deploy the public demo

Only the synthetic demo can be published. It has no vault, online search or agent access. The local service is never deployed.

## Enable the workflow source

1. Open **Settings → Pages** for the repository. Under **Build and deployment → Source**, select **GitHub Actions**. The repository must be eligible for Pages and have Actions enabled.
2. Check **Settings → Environments → github-pages**. GitHub can create it during the first deployment. If you manage environment protection rules, allow deployments from the configured default branch and satisfy any required approvals.
3. Open **Actions → Deploy GitHub Pages → Run workflow**, choose the default branch, and run it.

Pushes never deploy. A person has to start the workflow, and runs on other branches skip the build. The separate validation workflow checks pushes and pull requests.

## What gets published

The build runs `npm run build:demo`, which writes `dist-pages/`: the interface, the browser modules listed in `src/server/browser-modules.ts`, and `fixtures/`. A test checks that no service code is included. Preview the same files locally:

```sh
npm run build:demo
python3 -m http.server --bind 127.0.0.1 --directory dist-pages 8000
```

## Diagnose a failed or skipped run

- **Jobs skipped** — Confirm the event selected the repository's configured default branch and that the workflow exists there.
- **Configure Pages fails** — Confirm Pages is available and enabled and its source is **GitHub Actions**. Confirm repository policy permits the official Pages actions.
- **Deploy cannot get authorization** — Check the deploy job's `pages: write` and `id-token: write` permissions. Check environment branch rules and any pending approval. The repository-wide token default can stay read-only.
- **Deployment succeeds but the site or assets return 404** — Inspect the deployment URL, the artifact's root `index.html`, filename case, and asset paths at the repository subpath. Verify the action uploaded the intended output directory.

## Verify the live site

Open the successful run, match its commit to the intended release, and check both jobs. Follow the deployment URL displayed under the `github-pages` environment. Compose and export a packet on the live site, and repeat the affected behavior at narrow and wide viewport widths. Record the commit, run link, live URL and results in [EVIDENCE.md](../EVIDENCE.md). Update the live URL in [PROJECT_STATE.md](../PROJECT_STATE.md).

[GitHub Pages publishing source documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
