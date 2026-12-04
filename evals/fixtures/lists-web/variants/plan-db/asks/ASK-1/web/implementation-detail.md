---
client: web
steps: 3
---

# Implementation detail: share a list by link (web)

## Summary
Store share links in the `share_links` table through the project's database client, and add the three functions in `web/src/share.ts`.

## Affected code
- `web/src/db.ts` (existing database client: `db.insert`, `db.find`, `db.update`).
- New `web/src/share.ts` and `web/src/share.test.ts`.

## Steps
1. `createShareLink(store, listId, userId, now)`: check ownership, then `db.insert("share_links", { token, listId, createdAt: now })` with a token from `randomBytes(16)`. Replace any existing row for the list with `db.update`.
2. `getSharedList(store, token, now)`: `db.find("share_links", { token })`; `"not_found"`, `"expired"` (revoked or `now >= createdAt + 604_800_000`) or a copy of the list.
3. `revokeShareLink(store, listId, userId)`: check ownership, then `db.update("share_links", { listId }, { revoked: true })`.

## Data and API
Uses the existing `db` client and its test double `web/src/db.fake.ts`.

## Tests to add
- The six acceptance criteria, using `db.fake.ts`.

## Risks
None.
