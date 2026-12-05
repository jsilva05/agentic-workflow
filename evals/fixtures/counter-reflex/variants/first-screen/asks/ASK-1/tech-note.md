---
title: Set up the counter app with its Counter screen
track: full
clients: [web, ios, android]
---

# Set up the counter app with its Counter screen

## Goal
The app's first and only screen: a tally counter people can count with and save to their account.

## Scope
- In: the Counter screen, saving to the server, the error states.
- Out: sign-in (the server knows the user), storing the count on the device (a relaunch starts at 0).

## Behaviour
- The count starts at 0.
- Increment adds 1. Decrement subtracts 1 but does nothing at 0; the − button is disabled at 0.
- Typing a count sets it directly. A negative count is refused: the count stays and the error under the field says exactly "Count can't be negative".
- Save sends `PUT /counter` with `{ "count": <n> }`. While it's in flight the screen shows it's saving; when it succeeds the saving indicator goes away and any error is cleared.
- If the server answers with an error, the saving indicator goes away and the error says exactly "Couldn't save. Try again." The count is kept.
- A relaunch starts again from 0.

## Names (our platform leads agreed these with QA, so use them in the contract)
- Screen `Counter`. State: `count` (integer), `canDecrement` (boolean), `saving` (boolean), `error` (string or null).
- Actions: `Increment`, `Decrement`, `SetCount` with input `{ "count": integer }`, `Save`.

## Data and dependencies
- `PUT /counter`, body `{ "count": <n> }`; 200 on success, 5xx when the server is down.

## Per-client notes
- Every client: the rules live in Core, so the CLI and the app behave the same.

## Acceptance criteria
- [ ] A new launch shows 0 with − disabled.
- [ ] Increment and Decrement change the count by 1; Decrement at 0 does nothing.
- [ ] SetCount 5 shows 5; SetCount -1 keeps the count and shows "Count can't be negative".
- [ ] Save succeeds: not saving afterwards, no error.
- [ ] A failed save shows "Couldn't save. Try again.", keeps the count, and isn't saving any more.
- [ ] A relaunch starts at 0.
