# dev-overlay

Local dashboard of the repos under `~/dev/Coding`: web page (cmux pane) and a macOS overlay.

- Build: `npm run build` (server + web bundle in `dist/`). Test: `npm test`. Types: `npx tsc --noEmit`.
- Overlay (Swift): `./scripts/build-overlay.sh`. LaunchAgents: `./scripts/install-overlay.sh` (run from this checkout).
- **Go live** = verify (tests + build), merge to `main` with `--no-ff`, tag `vYYYY.MM.DD`, push, rebuild here,
  then restart the agents: `launchctl kickstart -k gui/$(id -u)/com.codingdashboard.server` (and `.overlay`).
- No `dev` branch yet: branch off `main` in a worktree and merge back `--no-ff`.
- Settings are in `data.json` (gitignored). Never commit it or any `HANDOFF*.md`.
- Internal names (`com.codingdashboard.*`, `x-coding-dashboard` header, `coding-dashboard-` cmux rule ids) kept from the old project on purpose.
