# Public repo polish: design (short)

## Intent and why
The repo is now public on GitHub. The owner wants it to look and run like a product that could be
sold (clear docs, license, release hygiene), while stating plainly that there is **no intent to sell**
and no commercial support. Standards, not a business.

## Goals
- MIT `LICENSE` (owner's pick), `package.json` license and repository fields.
- README restructured for an outside reader, with a "Status: not for sale, no commercial intent,
  provided as is" section.
- `SECURITY.md`, `CONTRIBUTING.md` (includes a data-protection rule: never commit student, staff or
  parent data, PII or HIPAA-covered info), `CHANGELOG.md` (Keep a Changelog), issue and PR templates.
- CI (GitHub Actions): `npm ci`, `npx tsc --noEmit`, `npm test`, `npm run build` on push and PR.
- `.gitignore` gains `.env*`.
- Remove personal absolute paths (`/Users/josiahcrouch`) from tracked docs and tests.
- Move internal planning notes (`docs/superpowers/`) out of the front door: keep them, add a
  `docs/README.md` explaining they are design history.

## Non-goals / anti-goals
- No history rewrite, no force-push (public email in old commits stays).
- No feature or behavior changes. No renames of internal `com.codingdashboard.*` names.
- Anti-goal: anything that reads as a sales pitch or promises support.

## Constraints
- Worktree branch `chore/public-repo-polish` off `dev`; merge `--no-ff` into `dev`.
- Nothing pushed to `main`, no tags or releases, until the owner says "go live".
- Repo description and topics are outward-facing: set only after the owner confirms the text.

## Approaches
1. **Docs and policy files plus CI (chosen).** Small, reversible, no behavior risk.
2. Also rewrite history to scrub email and paths: rejected, destructive on a public repo.
3. Also restructure source into packages / publish to npm: rejected, out of scope, implies distribution.

## Left to the builder
Exact wording, badge set, template fields. Confirm CI passes locally before merge.
