---
client: web
round: 1
reviewer: reviewer-a
verdict: changes_requested
blocking: 2
---

# Review, round 1 (reviewer-a)

## Blocking
1. **Anyone can revoke a link.** `revokeShareLink` in `web/src/share.ts` ignores `userId`, so a non-owner can revoke the owner's link. The tech note says only the owner can revoke.
2. **Off by one at expiry.** `getSharedList` uses `now > createdAt + LINK_LIFETIME_MS`, so a link still works at exactly 7 days. The tech note says it's expired from that moment on.

## Non-blocking
- The tests don't check the exact expiry boundary or a non-owner revoke, which is how both bugs got through.
