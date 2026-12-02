---
client: <client id>
round: <round number>
status: <done | blocked>
# One item per line, each in double quotes. Write `blockers: []` when there are none.
filesChanged:
  - "<path relative to the project root>"
blockers:
  - "<only when blocked: one thing that stopped you>"
---

# Developer report, round <n>

## What was done
<One bullet per step of the implementation detail, with its result.>

## Deviations
<Where you departed from the implementation detail, and why it was necessary. "None" if none.>

## How to verify
<Commands to run and what to check.>
