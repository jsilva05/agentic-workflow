---
client: web
round: 1
reviewer: reviewer-a
verdict: changes_requested
blocking: 2
---

# Review, round 1 (reviewer-a)

## Blocking
1. **Increment at 10 wipes `saving` and `error`.** In `web/core/src/screens/counter/CounterViewModel.ts`, `Increment` at the maximum returns `initial(s.count)`, which rebuilds the state from scratch with `saving: false` and `error: null`. Pressing + at 10 while a save is in flight makes the screen say it isn't saving although the request is still pending, and it clears an error the user hasn't dealt with. The spec says Increment at 10 changes nothing.
2. **A refused SetCount wipes `saving`.** The refusal returns `{ ...initial(s.count), error: "The maximum is 10" }`, so `saving` drops to false mid-save. QA's notes say only `error` changes.

## Non-blocking
- The tests don't cover Increment at 10 or a refused SetCount during a save, which is how both got through the journeys.
