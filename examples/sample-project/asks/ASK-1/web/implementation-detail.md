---
client: web
steps: 4
---

# Implementation detail: share a list by link (web)

## Summary
Add the share dialog to the list screen, a public read-only route, and the API calls to create, read and revoke links.

## Affected code
- `web/src/lists/ListToolbar.tsx`, new `web/src/share/ShareDialog.tsx`, new route `web/src/routes/share.$token.tsx`, `web/src/api/share.ts`.

## Steps
1. API client: `createShareLink(listId)`, `revokeShareLink(listId)`, `getSharedList(token)`.
2. `ShareDialog`: link field, copy with a live-region confirmation, revoke with confirmation.
3. Public route `/share/:token`: read-only list, or the expired message on 410.
4. Tests: unit tests for the dialog states, an end-to-end test for create → open → revoke.

## Tests to add
- Dialog: copy confirmation, revoke flow, focus trap.
- E2E: a link opens the list without an account; a revoked link shows the expired page.

## Risks
- The public route must not load the signed-in app shell, or it leaks the navigation.
