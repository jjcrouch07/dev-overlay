# Contributing

Thanks for taking an interest. **Provided as is, no support, not for sale.** This is a personal project:
issues are welcome, pull requests are reviewed on a best-effort basis and may be declined.

## Data protection (read first)

Never include personal, student, staff, parent, PII or HIPAA-covered data in code, tests, fixtures,
screenshots, issues, pull requests or logs. Use obviously fake data (`/Users/example`, `acme/widgets`).
Never commit secrets, `.env` files, `data.json` or `HANDOFF*.md`.

## Setup and checks

```
npm ci
npx tsc --noEmit
npm test
npm run build
```

All four must pass before you open a pull request. The macOS overlay (`./scripts/build-overlay.sh`)
needs Xcode Command Line Tools and is not built in CI.

## Branching

- `main` is go-live only. `dev` is the integration branch and the base for all work.
- One branch per change, cut from `dev`, with a new name each time.
- Merge with `--no-ff` (no squash, no fast-forward) so the branch stays visible in the graph.
- Never commit directly on `main` or `dev`.

## Commits

Small, one logical change each, [Conventional Commits](https://www.conventionalcommits.org/)
(`feat:`, `fix:`, `docs:`, `chore:`, `style:`, `test:`, `ci:`).

## Changelog

Add a line under `## [Unreleased]` in `CHANGELOG.md` for any user-visible change.
Releases are described in [RELEASING.md](RELEASING.md).
