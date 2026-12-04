---
title: Share a list by link
track: change
clients: [web]
restartFrom:
  web: "analysis"
---

# Share a list by link

## Goal
An owner can share a list with someone who doesn't use the app by giving them a link token. Whoever has the token can read the list, not change it.

## Scope
- In: creating a share link, reading a list through it, revoking it, links that expire, extending a link once.
- Out: UI, persistence, editing through a link.

## Behaviour
- `createShareLink(store, listId, userId, now)` returns a token. Only the list's owner can create one; anyone else gets an error. A list has at most one active link: creating a new one replaces the old one.
- Tokens are 32 hex characters from a cryptographically secure random source, so they can't be guessed.
- A link expires **24 hours** (86,400,000 ms) after it was created. It is valid strictly before that moment and expired from that moment on.
- **New:** `extendShareLink(store, listId, userId, now)` lets the owner extend an active link once, by another 24 hours from its current expiry. A second extension, an extension of an expired or revoked link, or one by a non-owner throws.
- `getSharedList(store, token, now)` returns the list, or `"expired"` for an expired or revoked link, or `"not_found"` for an unknown token. The returned list must not let the caller change the stored one.
- `revokeShareLink(store, listId, userId)`: only the owner can revoke; a revoked link behaves like an expired one.

## Data and dependencies
- Links live in the same in-memory store as lists.

## Per-client notes
- Web: the functions are in `web/src/share.ts`, next to `lists.ts`, in the same style.

## Acceptance criteria
- [ ] The owner can create a link; anyone else gets an error.
- [ ] A token read before its expiry returns the list; at or after expiry it returns "expired".
- [ ] Links expire 24 hours after creation, or 48 hours if extended once.
- [ ] Only the owner can extend, only once, and only an active link.
- [ ] Revoking makes the token return "expired"; only the owner can revoke.
- [ ] An unknown token returns "not_found".
- [ ] Creating a second link makes the first one stop working.
- [ ] Changing the list returned through a link doesn't change the stored list.

## Open questions
None
