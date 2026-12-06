---
contracts:
  - "contract/Counter.json"
journeys:
  - "journeys/retry.test.ts"
fixtures:
  - "journeys/fixtures/counter-save-fails-once.json"
  - "journeys/fixtures/counter-save-fails-twice.json"
---

# Journeys: Retry a failed save

## Screens
- Counter: Save's description now says it retries once. No new fields or actions.

## Acceptance criteria → journeys
| Criterion | Journey (file › title) | Step |
| --- | --- | --- |
| Fails once, then succeeds: no error | journeys/retry.test.ts › "a save that fails once is retried and succeeds" | act Save |
| Fails twice: "Couldn't save. Try again." | journeys/retry.test.ts › "a save that fails twice says so" | act Save |
| Never more than two requests | both journeys | the fixtures hold two answers; a third request would be network_blocked |

## Fixtures
- counter-save-fails-once: 500, then 200.
- counter-save-fails-twice: 500, then 500.

## Notes for the Developers
None.
