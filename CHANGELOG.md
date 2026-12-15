# Changelog

All notable changes are recorded here, in the [Keep a Changelog](https://keepachangelog.com/) style.
Releases are tagged by date (`vYYYY.MM.DD`, then `-2`, `-3` for further releases the same day), not
SemVer. See [RELEASING.md](RELEASING.md).

## [Unreleased]

### Added
- MIT license, package metadata, and `.env` files ignored by git.
- Public-facing README with a plain "provided as is, no support, not for sale" status.
- Security policy, contributing guide, issue and pull request templates.
- CI (types, tests, build) and a tag-triggered GitHub Release workflow, with `RELEASING.md`.

### Changed
- Local absolute paths and personal names removed from the current tracked tests and docs (earlier commits are unchanged).
- Real school project names and a collaborator-style fixture name replaced with neutral examples in tests and design history (earlier commits are unchanged).
- Design specs and plans (`docs/superpowers/`) are no longer tracked; they stay local.
