# Contributing

## Define the change

Start with an issue or agreed brief. Describe the user outcome, constraints, and observable acceptance criteria. For a bug, capture reproduction steps, expected and actual behavior, and the affected environment.

## Work on a focused branch

Confirm the repository's configured default branch in GitHub. Update your remote-tracking references with `git fetch origin`, then start a descriptive branch from `origin/<default-branch>` using `git switch -c <topic> origin/<default-branch>`. Substitute the actual branch names. Keep commits small and leave unrelated changes for another branch.

## Verify and open a pull request

- Run `npm ci`, then `npm run check` for types, unit tests and repository tests. Run `npm run test:e2e` for browser tests, which need Google Chrome.
- Use synthetic data in tests and screenshots. Never commit anything from `workspace/`, a private character or an image from the online gallery.
- Run `npm run fixtures` only when you change `src/synth/`. It takes a few minutes and rewrites every built-in image.
- For site changes, start the app with the [README](README.md) command. Check a narrow and wide viewport, keyboard navigation, and the affected interaction.
- Update user or deployment instructions when behavior changes. Update [project state](PROJECT_STATE.md) and the [feature matrix](FEATURE_MATRIX.md) for status changes. Record commands, results, and limitations in [EVIDENCE.md](EVIDENCE.md).
- Open a pull request against the configured default branch. Link the issue, map evidence to acceptance criteria, and confirm the validation check and relevant review requirements before merging.
- If the change affects releases, follow the [release checklist](.github/RELEASE_CHECKLIST.md). Verify the deployment for the merged commit and load the live site before recording a live result.
