# Track work with GitHub Projects

Project-board settings, views, and board items live in GitHub Projects outside ordinary repository files. A repository created from this template needs its own linked project or a link to an existing board.

## Link a board

1. Open the repository's **Projects** tab. Check for an existing board intended for the repository. If you already have a suitable board under the owner, link it here.
2. If none exists, create a project under the repository's user or organization owner and link it from the repository **Projects** tab.
3. Open the project's **Settings** and edit or create the fields below. Review project visibility and access before adding issues.
4. Open the repository's **Projects** tab again and verify the board is listed. Record the URL in [PROJECT_STATE.md](../PROJECT_STATE.md).

## Fields

| Field | Type | Values or use |
| --- | --- | --- |
| Status | Single select | Backlog, Ready, In Progress, In Review, Done |
| Priority | Single select | Low, Medium, High, Critical |
| Size | Single select | XS, S, M, L, XL |
| Area | Single select | Documentation, Frontend, Automation, Tests, Release |
| Target | Date | Target review or release date. Use text instead if a release label is more useful. |

## Views

Create each view with **New view**, choose its layout, apply filters and grouping, then save the view.

| View | Layout | Configuration |
| --- | --- | --- |
| Active Work | Board | Group by Status. Show Ready, In Progress, and In Review. |
| Backlog | Table | Filter to Backlog and show Priority, Size, and Area. |
| Release | Table | Show items with Target set. Sort by Target and display Status. |
| Completed | Table | Filter to Done and show Target and Area. |

For a shared board, add a repository filter to the views where only this repository's items should appear.

## Issue and pull request flow

- Add a repository issue to the project and start it in **Backlog**. Set Priority, Size, Area, and Target as appropriate.
- Move to **Ready** once the outcome and acceptance criteria are clear. Move to **In Progress** when assigned and started.
- Link the pull request to its issue with a closing reference when appropriate, and move the issue to **In Review**. Track the issue as the main work item and use its linked pull request to follow review.
- Move to **Done** after the acceptance criteria are verified and any required release checks are recorded. Review any board automation that moves closed items to Done so it matches your release criteria.

[GitHub Projects documentation](https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects)
