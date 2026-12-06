---
contracts:
  - "contract/Counter.json"
journeys:
  - "journeys/load.test.ts"
fixtures:
  - "journeys/fixtures/counter-loads-7.json"
  - "journeys/fixtures/counter-load-fails.json"
---

# Journeys: Show the saved count at launch

## Screens
- Counter: adds `loading`; `error` can say "Couldn't load your count."

## Acceptance criteria → journeys
| Criterion | Journey (file › title) | Step |
| --- | --- | --- |
| A saved count of 7 shows once loaded | journeys/load.test.ts › "the saved count shows at launch" | precondition |
| A failed load shows 0 and the error | journeys/load.test.ts › "a failed load says so" | precondition |

## Fixtures
- counter-loads-7: GET /counter answers { count: 7 }. counter-load-fails: 500.

## Notes for the Developers
- None.
