---
client: web
round: 3
status: done
filesChanged:
  - "web/src/api/share.ts"
  - "web/src/share/ShareDialog.tsx"
  - "web/src/routes/share.$token.tsx"
  - "web/e2e/share.spec.ts"
blockers: []
---

# Developer report, round 3

## What was done
- Iteration 2: the dialog shows the expiry date, and the public route shows "This link has expired" on 410.
- E2E covers an expired link with a mocked clock.

## Deviations
None.
