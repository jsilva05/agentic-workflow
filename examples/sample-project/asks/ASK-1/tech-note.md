---
title: Share a list by link
track: full
clients: [web]
approved: true
restartFrom:
  web: "implementation"
---

# Share a list by link

## Goal
Anyone with a list can share it with people who don't use the app, by sending a link. Recipients see the list read-only in their browser, without an account.

## Scope
- In: creating a share link from a list, copying it, revoking it, a read-only list page, links that expire after 7 days.
- Out: editing through the link, sharing with specific people, analytics on link views.

## Behaviour
- The owner opens **Share** on a list and gets a link. Opening Share again shows the same link while it's valid.
- A link expires 7 days after it was created. The share dialog shows the expiry date. After expiry, the page says the link has expired and offers nothing else.
- **Revoke** invalidates the link at once. A new link can be created afterwards.
- The read-only page shows the list title and items in their current state, not a snapshot.

## Data and dependencies
- New `share_links` table: list id, token (128-bit, URL-safe), created at, expires at, revoked at.
- `GET /share/:token` returns the list or 410 Gone when expired or revoked.

## Per-client notes
- Web: share dialog on the list screen; the read-only page is a new public route.
- Android: share sheet with the system share intent (iteration 1; unchanged by iteration 2).

## Acceptance criteria
- [ ] The owner can create, copy and revoke a link from the list screen.
- [ ] Opening a valid link without an account shows the list read-only.
- [ ] A link older than 7 days shows "This link has expired" and no list content.
- [ ] A revoked link behaves like an expired one.
- [ ] The share dialog shows the expiry date in the user's locale.

## Open questions
None
