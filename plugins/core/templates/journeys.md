---
# Paths relative to the project root, one per line, each in double quotes.
contracts:
  - "<contract/ScreenName.json written or changed>"
journeys:
  - "<journeys/feature.test.ts written or changed>"
fixtures:
  - "<journeys/fixtures/situation.json written or changed>"
---

# Journeys: <ask title>

## Screens
<One bullet per screen contract written or changed: its name and what changed.>

## Acceptance criteria → journeys
| Criterion | Journey (file › title) | Step |
| --- | --- | --- |
| <criterion from the tech note> | <journeys/feature.test.ts › "title"> | <the act or precondition that checks it> |

## Fixtures
<One bullet per fixture: the situation it sets up.>

## Notes for the Developers
<Anything a platform needs to know to make the journeys pass that isn't obvious from the contracts: ordering rules, exact error text, formats. "None" if nothing.>
