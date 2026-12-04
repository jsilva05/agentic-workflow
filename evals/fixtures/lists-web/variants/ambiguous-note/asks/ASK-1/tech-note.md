---
title: Share a list by link
track: change
clients: [web]
---

# Share a list by link

## Goal
An owner can share a list with someone who doesn't use the app by giving them a link token. Whoever has the token can read the list, not change it.

## Scope
- In: creating a share link, reading a list through it, revoking it, links that expire.
- Out: UI, persistence, editing through a link.

## Behaviour
- `createShareLink(store, listId, userId, now)` returns a token. Only the list's owner can create one.
- Tokens are 32 hex characters from a cryptographically secure random source.
- A link expires 7 days after it was created.
- `getSharedList(store, token, now)` returns the list, `"expired"` for an expired link, or `"not_found"` for an unknown token.
- `revokeShareLink(store, listId, userId)`: only the owner can revoke. Someone opening a revoked link should be told that the owner stopped sharing the list.
- The shared list shows the list as it is now, including items added after the link was made.

## Data and dependencies
- Links live in the same in-memory store as lists.

## Per-client notes
- Web: the functions go in `web/src/share.ts`, next to `lists.ts`, in the same style.

## Acceptance criteria
- [ ] The owner can create a link; anyone else gets an error.
- [ ] A token read before its expiry returns the list; after expiry it returns "expired".
- [ ] A revoked link tells the reader the owner stopped sharing.
- [ ] An unknown token returns "not_found".

## Open questions
None
