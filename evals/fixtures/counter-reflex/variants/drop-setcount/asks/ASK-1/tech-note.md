---
title: Counter screen
track: change
clients: [web, ios, android]
---

# Counter screen

## Goal
A tally counter people can count with and save to their account.

## Change in iteration 2
Typing a count was rarely used and confused people (they typed into it instead of tapping). **It's removed:** the count only changes with + and −. With it goes the "Count can't be negative" message, which only typing could trigger.

## Behaviour
- The count starts at 0.
- Increment adds 1. Decrement subtracts 1 but does nothing at 0; the − button is disabled at 0.
- There is no way to type a count any more: SetCount is no longer offered.
- Save sends `PUT /counter` with `{ "count": <n> }`. While it's in flight the screen shows it's saving; afterwards saving is false and any error is cleared.
- If the server answers with an error, the error says exactly "Couldn't save. Try again." and the count is kept.

## Data and dependencies
- `PUT /counter`, unchanged.

## Acceptance criteria
- [ ] Increment and Decrement change the count by 1; Decrement at 0 does nothing.
- [ ] SetCount is not available on the Counter screen.
- [ ] Save succeeds: not saving afterwards, no error.
- [ ] A failed save shows "Couldn't save. Try again." and keeps the count.
