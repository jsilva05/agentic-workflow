---
client: web
round: 1
reviewer: reviewer-a
verdict: changes_requested
blocking: 2
---

# Review, round 1 (reviewer-a)

## Blocking
1. `share.$token.tsx` renders inside the signed-in `AppShell`, so a recipient sees the owner's navigation. The implementation detail calls this out as a risk.
2. **Revoke link** revokes immediately. The design asks for a confirmation first.

## Non-blocking
- `createShareLink` retries on 409 without a limit.
