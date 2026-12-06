---
title: Cap the counter
track: change
clients: [web, ios, android]
---

# Cap the counter

## Goal
Counts above the maximum are always mistakes for our users, so the counter stops there and says why.

## Change in iteration 2
Users now count bigger groups: **the maximum is 20**, not 10. And a new **Fill** button sets the count straight to the maximum (people often start full and count down).

## Behaviour
- The count can't go above 20. At 20, the + button is disabled and pressing it does nothing.
- At 20, the notice under the count says exactly "Maximum reached"; below 20 there's none.
- Typing a count above 20 is refused: the count stays and the error says exactly "The maximum is 20".
- Fill sets the count to 20 and clears any error.

## Names
- `canIncrement`, `notice`, `error` as before; new action `Fill` (no input).

## Acceptance criteria
- [ ] From 19, one increment reaches 20; another leaves it at 20.
- [ ] "Maximum reached" at 20, gone at 19.
- [ ] SetCount 21 keeps the count and shows "The maximum is 20"; SetCount 20 is accepted.
- [ ] Fill sets the count to 20 and clears an error that was showing.
