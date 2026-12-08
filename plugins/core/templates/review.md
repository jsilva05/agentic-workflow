---
client: <client id>
round: <round number>
reviewer: <reviewer | reviewer-a | reviewer-b, as your task says>
verdict: <pass | changes_requested>
blocking: <number of blocking findings; 0 exactly when verdict is pass>
---

# Review, round <n>

## Blocking
<Each finding the Developer must fix before this can ship: file:line, what's wrong, why it matters, what a fix looks like. "None" if none.>
1. <finding>

## Non-blocking
<Improvements worth considering. They don't send the work back. "None" if none.>
- <finding>

## Checked against the spec
<Each acceptance criterion or plan step, and whether the code meets it.>
- [x] <criterion>
