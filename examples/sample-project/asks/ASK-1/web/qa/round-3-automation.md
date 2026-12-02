---
client: web
round: 3
kind: automation
verdict: pass
blocking: 0
testsAdded:
  - "web/e2e/share-expiry.spec.ts"
---

# QA report, round 3 (automation)

Suite: 11 unit tests and 8 end-to-end tests, all passing.

| Criterion | Result |
| --- | --- |
| A link older than 7 days shows "This link has expired" | pass |
| The dialog shows the expiry date in the user's locale | pass |
