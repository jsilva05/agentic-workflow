---
client: <client id>
round: <round number>
kind: <automation | exploratory>
verdict: <pass | fail>
blocking: <number of blocking issues; 0 exactly when verdict is pass>
# One item per line, each in double quotes.
testsAdded:
  - "<test file added or changed, relative to the project root>"
---

# QA report, round <n> (<kind>)

## Results per acceptance criterion
| Criterion | Result | Evidence |
| --- | --- | --- |
| <criterion> | pass / fail | <test name, or steps and what you saw> |

## Blocking issues
<For each: steps to reproduce, expected, actual. "None" if none.>
1. <issue>

## Other observations
<Not blocking. "None" if none.>
