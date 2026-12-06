---
contracts:
  - "contract/Counter.json"
journeys:
  - "journeys/cap.test.ts"
fixtures: []
---

# Journeys: Cap the counter at 10

## Screens
- Counter: adds `canIncrement` (false at 10) and `notice` ("Maximum reached" at 10, null below); `SetCount` above 10 is refused with "The maximum is 10" in `error`.

## Acceptance criteria → journeys
| Criterion | Journey (file › title) | Step |
| --- | --- | --- |
| From 9, one increment reaches 10; another leaves it at 10 | journeys/cap.test.ts › "the count stops at 10 and says so" | the two Increment steps from 9 |
| At 10 `canIncrement` is false, below 10 it's true | same | precondition, Increment to 10, Decrement to 9 |
| "Maximum reached" at 10, gone at 9 | same | Increment to 10, Decrement to 9 |
| SetCount 11 refused with "The maximum is 10"; SetCount 10 accepted | same | the two SetCount steps |
| Saving at 10 succeeds | same | Save |

## Fixtures
- Reuses counter-saves (PUT /counter answers 200).

## Notes for the Developers
- Increment at 10 changes nothing at all: the state stays exactly as it was, including `saving` and `error`.
- A refused SetCount only sets `error`; everything else, `saving` included, stays as it was.
