# Security policy

## Reporting a vulnerability

Please report vulnerabilities **privately** using GitHub's "Report a vulnerability" button on the
repository's Security tab (private security advisories). Do not open a public issue or pull request for a
vulnerability.

Reports are handled on a best-effort basis. There is no response-time guarantee. Provided as is, no
support, not for sale.

## Supported versions

Only the latest `main` is supported. There are no backports.

## Scope

- The dashboard server listens on `127.0.0.1` only and is meant for a single local user.
- The file viewer must stay inside scanned repos and worktrees and must never read git's own `.git` folder.
- The one action (start Claude Code) needs a custom header and a matching origin.

Reports that show any of these boundaries being bypassed are the most useful.

## Please do not send personal data

Do not include personal, student, staff or parent data, PII or HIPAA-covered information in a report,
including screenshots and logs. Redact or use fake data.
