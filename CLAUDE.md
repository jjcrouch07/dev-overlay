# dev-overlay

Local dashboard of the repos under `~/dev/Coding`: web page (cmux pane) and a macOS overlay.

- Build: `npm run build` (server + web bundle in `dist/`). Test: `npm test`. Types: `npx tsc --noEmit`.
- Overlay (Swift): `./scripts/build-overlay.sh`. LaunchAgents: `./scripts/install-overlay.sh` (run from this checkout).
- Branches: `main` is go-live only. `dev` is the integration branch and the base for all work.
  Branch each feature/fix off `dev` in a worktree, merge it back into `dev` with `--no-ff`, then remove the worktree.
  Never commit directly on `main` or `dev`. Hotfixes branch off `main` and merge into both `main` and `dev`.
- **Go live** (only when told to): verify `dev` (tests + build, show the output), merge `dev` into `main` with `--no-ff`,
  tag `vYYYY.MM.DD` (add `-2`, `-3` for a second release the same day), push `main`, the tag and `dev`, rebuild in this
  checkout (on `main`), then restart the agents: `launchctl kickstart -k gui/$(id -u)/com.codingdashboard.server` (and `.overlay`).
- Settings are in `data.json` (gitignored). Never commit it or any `HANDOFF*.md`.
- Internal names (`com.codingdashboard.*`, `x-coding-dashboard` header, `coding-dashboard-` cmux rule ids) kept from the old project on purpose.
- Design specs and plans (`docs/superpowers/`) are gitignored on purpose: the repo is public and those notes tend to
  name real projects and people. Keep them local; never `git add -f` them.
