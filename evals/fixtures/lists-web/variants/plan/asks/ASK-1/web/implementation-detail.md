---
client: web
steps: 4
---

# Implementation detail: share a list by link (web)

## Summary
Add `web/src/share.ts` with three functions over the existing in-memory store, following the style of `lists.ts` (plain functions that take the store first), and cover them with Vitest tests.

## Affected code
- `web/src/lists.ts`: add `shareLinks: Map<string, ShareLink>` to `Store` and to `createStore()`.
- New `web/src/share.ts` and `web/src/share.test.ts`.

## Steps
1. In `lists.ts`, add `interface ShareLink { token; listId; createdAt; revoked }` and the `shareLinks` map (keyed by token) to `Store` and `createStore()`. Verify: `npm test` still passes.
2. `createShareLink(store, listId, userId, now)`: throw unless the list exists and `userId` is its owner; delete any existing link for the list; token = `randomBytes(16).toString("hex")` from `node:crypto`; store and return it.
3. `getSharedList(store, token, now)`: `"not_found"` for an unknown token; `"expired"` when revoked or when `now >= createdAt + 604_800_000`; otherwise a deep copy of the list (`structuredClone`).
4. `revokeShareLink(store, listId, userId)`: throw unless `userId` owns the list; mark its link revoked.

## Data and API
No new modules. `now` is passed in (a number in ms) so tests control time.

## Tests to add
- Owner creates a link; a non-owner gets an error.
- Valid 1 ms before expiry; `"expired"` exactly at expiry and after.
- Revoke → `"expired"`; non-owner revoke throws.
- Unknown token → `"not_found"`.
- A second link replaces the first.
- Mutating the returned list leaves the stored list unchanged.

## Risks
None.
