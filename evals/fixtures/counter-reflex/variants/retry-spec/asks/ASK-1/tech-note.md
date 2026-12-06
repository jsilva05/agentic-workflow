---
title: Retry a failed save
track: change
clients: [web, ios, android]
---

# Retry a failed save

## Goal
The account server drops a request now and then. Most failures go away on a second try, so the app tries again by itself before bothering the user.

## Scope
- In: one automatic retry of a failed save.
- Out: retrying more than once; retrying anything other than Save.

## Behaviour
- When a save fails, the app waits a moment and sends it once more.
- If the retry succeeds, the user sees a normal successful save: no error.
- If the retry fails too, the error says "Couldn't save. Try again." as today.

## Data and dependencies
- `PUT /counter`, unchanged.

## Acceptance criteria
- [ ] A save that fails once and then succeeds ends without an error.
- [ ] A save that fails twice ends with "Couldn't save. Try again."
- [ ] The app never sends more than two requests for one Save.
