---
client: web
round: 1
status: done
filesChanged:
  - "web/src/api/share.ts"
  - "web/src/share/ShareDialog.tsx"
  - "web/src/routes/share.$token.tsx"
  - "web/src/lists/ListToolbar.tsx"
  - "web/src/share/ShareDialog.test.tsx"
  - "web/e2e/share.spec.ts"
blockers: []
---

# Developer report, round 1

## What was done
- Step 1: API client with create, revoke and fetch.
- Step 2: `ShareDialog` with copy and revoke.
- Step 3: public `/share/:token` route.
- Step 4: unit tests (9) and an end-to-end test; all pass.

## Deviations
None.
