# Deployments

The workflows call shared workflows in [navikt/reops-workflows](https://github.com/navikt/reops-workflows).

| Workflow         | Trigger                                            | Behaviour                                                                                                                                       |
| ---------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `CI`             | Pull requests                                      | Lint, build, unit tests and E2E tests.                                                                                                          |
| `Release`        | Push to `main`                                     | CI, build the image once, deploy it to dev and then prod, and tag the commit as `release-<timestamp>` with the image as tag message.            |
| `Refresh`        | Daily at 03:07 UTC, or manually                    | Rebuild the commit in the newest `release-*` tag with fresh base images and no build cache, and deploy it to dev and then prod. Creates no tag. |
| `Roll back`      | Manually, with a `release-*` tag                   | Deploy the image recorded in the tag to dev and prod without rebuilding, and tag the commit again so refresh keeps the rolled-back code.        |
| `Deploy to test` | Manually, choose the branch in "Use workflow from" | CI, build and deploy to the test app (`reops-innblikk-frontend-test`).                                                                          |

Dev and prod only get code from `main`. Release, refresh and rollback share one
concurrency group, so they run one at a time in order and are never cancelled.

## Roll back

1. Find the release tag to go back to under **Tags** on GitHub, or with
   `git ls-remote --tags origin 'release-*'`.
2. Open **Actions → Roll back → Run workflow**, keep **Use workflow from** set to
   `main`, and enter the tag.
3. Revert the change in `main` as well. A rollback lasts until the next merge.

See [Tagger og images](https://github.com/navikt/reops-workflows/blob/main/docs/tagger-og-images.md)
for how release tags and images relate.
