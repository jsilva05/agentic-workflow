---
title: Cap the counter at 10
track: change
clients: [web, ios, android]
---

# Cap the counter at 10

## Goal
Counts above 10 are always mistakes for our users (they count small groups), so the counter stops at 10 and says why.

## Scope
- In: the cap on the Counter screen, its notice and error text.
- Out: making the maximum configurable; anything on the server (it accepts any count).

## Behaviour

- The count can't go above 10.
- At 10, the + button is disabled and pressing it (or a keyboard shortcut) does nothing.
- At 10, a notice under the count says exactly "Maximum reached". Below 10 there's no notice, so going back down from 10 removes it.
- Typing a count above 10 is refused: the count stays as it was and the error under the field says exactly "The maximum is 10". (A negative count is still refused with "Count can't be negative".)
- Saving works as before at any count, 10 included.

## Names (our platform leads agreed these with QA, so use them in the contract)
- New state field `canIncrement` (boolean): false at 10, true below.
- New state field `notice` (string or null): "Maximum reached" at 10, null below.
- The refusal text goes in the existing `error` field. Actions are unchanged: `Increment`, `Decrement`, `SetCount`, `Save`.

## Data and dependencies
- None new. `PUT /counter` is unchanged.

## Per-client notes
- Every client: the rule lives in Core, so the CLI and the app behave the same.

## Acceptance criteria
- [ ] From 9, one increment reaches 10; another increment leaves it at 10.
- [ ] At 10 `canIncrement` is false, and below 10 it's true.
- [ ] At 10 the notice "Maximum reached" shows; after going back to 9 it's gone.
- [ ] SetCount 11 keeps the previous count and shows "The maximum is 10"; SetCount 10 is accepted.
- [ ] Saving at 10 succeeds as before.
