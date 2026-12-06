---
client: web
steps: 3
---

# Implementation detail: Cap the counter at 10 (web)

## Summary
The cap is a Core rule: `CounterViewModel` gets a maximum, two derived state fields (`canIncrement`, `notice`) and the refusal of SetCount above 10. The node and the CLI need no change: the node already exposes the whole state and every action.

## Affected code
- `web/core/src/screens/counter/CounterViewModel.ts`: `CounterState`, `initial` and `counted`, `update` for Increment and SetCount.
- `web/core/src/screens/counter/CounterCap.test.ts` (new): the cap's tests.

## Steps
1. **State.** In `CounterViewModel.ts`, add `const MAX = 10`, add `canIncrement: boolean` and `notice: string | null` to `CounterState`, and derive them where `canDecrement` is derived, in both `initial` and `counted`: `canIncrement: count < MAX`, `notice: count >= MAX ? "Maximum reached" : null`. Verify: `bun test` in `web/` still passes.
2. **Rules.** In `update`: `Increment` returns `[s, []]` unchanged when `!s.canIncrement`; `SetCount` above `MAX` returns `[{ ...s, error: "The maximum is 10" }, []]` (only `error` changes). Verify: `bun test`.
3. **Tests and journeys.** Add `CounterCap.test.ts` (below). Verify: `bun test` in `web/`, then `bun run --cwd journeys test:web`.

## Tests to add
- 9 → Increment → 10 with `canIncrement` false and notice "Maximum reached"; Increment again stays at 10.
- Increment at 10 during a save leaves `saving` true and keeps an existing `error`.
- Decrement from 10 → 9 clears the notice and re-enables increment.
- SetCount 11 keeps the count, sets "The maximum is 10", leaves `saving` as it was; SetCount 10 is accepted.

## Risks
None.
