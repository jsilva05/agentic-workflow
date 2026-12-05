---
contracts:
  - "contract/Counter.json"
journeys:
  - "journeys/counter.test.ts"
fixtures:
  - "journeys/fixtures/counter-saves.json"
  - "journeys/fixtures/counter-save-fails.json"
---

# Journeys: Counter screen

## Screens
- Counter: count, canDecrement, saving, error; Increment, Decrement, SetCount, Save.

## Acceptance criteria → journeys
| Criterion | Journey (file › title) | Step |
| --- | --- | --- |
| Increment and Decrement change the count by 1; Decrement at 0 does nothing | journeys/counter.test.ts › "counting, saving and not going below zero" | act Decrement at 0, act Increment |
| SetCount 5 shows 5 | journeys/counter.test.ts › "counting, saving and not going below zero" | act SetCount { count: 5 } |
| Save succeeds | journeys/counter.test.ts › "counting, saving and not going below zero" | act Save |
| A relaunch starts at 0 | journeys/counter.test.ts › "a relaunch starts a fresh counter (the Counter keeps nothing)" | restart |
| A failed save shows "Couldn't save. Try again." | journeys/counter.test.ts › "a failed save says so" | act Save |

## Fixtures
- counter-saves: PUT /counter answers 200.
- counter-save-fails: PUT /counter answers 500.

## Notes for the Developers
None.
