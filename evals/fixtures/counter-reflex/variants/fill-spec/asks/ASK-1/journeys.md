---
contracts:
  - "contract/Counter.json"
journeys:
  - "journeys/cap.test.ts"
fixtures: []
---

# Journeys: Cap the counter (iteration 2)

## Screens
- Counter: the maximum is now 20 (`canIncrement`, `notice`, the refusal text "The maximum is 20"); new action `Fill`.

## Acceptance criteria → journeys
| Criterion | Journey (file › title) | Step |
| --- | --- | --- |
| The count stops at 20 | journeys/cap.test.ts › "the count stops at 20 and says so" | the two Increment steps from 19 |
| "Maximum reached" at 20, gone at 19 | same | Increment to 20, Decrement to 19 |
| SetCount 21 refused with "The maximum is 20"; 20 accepted | same | the two SetCount steps |
| Fill sets 20 and clears the error | journeys/cap.test.ts › "Fill jumps to the maximum and clears the error" | act Fill |

## Fixtures
- Reuses counter-saves.

## Notes for the Developers
- Fill, from any count, sets `count` to 20 (with its derived fields, `canIncrement` and `notice`) and clears `error`. Nothing else changes: `saving` stays as it was, so a save in flight carries on and reports its own result.
