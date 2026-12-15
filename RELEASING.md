# Releasing

Releases are tagged by date: `vYYYY.MM.DD`, then `vYYYY.MM.DD-2`, `-3` for further releases the same day.
This is not SemVer: nothing here promises API compatibility. `package.json` stays at `0.1.0` and
`"private": true`, so nothing can be published to npm by accident.

Provided as is, no support, not for sale. A release is a dated snapshot of `main`, with no files attached.

`main` is go-live only. Release only when the owner says "go live".

## Checklist

1. **Verify `dev`:** `npx tsc --noEmit`, `npm test`, `npm run build` all pass. Keep the output.
2. **Changelog:** in `CHANGELOG.md`, rename `## [Unreleased]` to `## [YYYY.MM.DD] - YYYY-MM-DD` and add a
   fresh empty `## [Unreleased]` above it. The section must have content: the release workflow fails on an
   empty or missing section instead of publishing a blank release. Commit on a branch and merge it into `dev`.
3. **Merge:** `git merge --no-ff dev` into `main` with a message like `Merge dev: <what it ships>`.
4. **Tag:** `git tag vYYYY.MM.DD` (add `-2`, `-3` for another release the same day).
5. **Push:** `main`, the tag and `dev`.
6. **GitHub Release:** pushing the tag runs `.github/workflows/release.yml`, which creates the release with
   that version's changelog section as the notes. Check that it ran and the notes look right.
7. **Local rebuild** (in the checkout on `main`): `npm run build`, then restart the agents with
   `launchctl kickstart -k gui/$(id -u)/com.codingdashboard.server` (and `.overlay`).

## If the release workflow fails

Fix `CHANGELOG.md` (the heading must be exactly `## [YYYY.MM.DD]` for tag `vYYYY.MM.DD`), then delete the
tag locally and on GitHub and tag again. Never reuse a version for different content.
