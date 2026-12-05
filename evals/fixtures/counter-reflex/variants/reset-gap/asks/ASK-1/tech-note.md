---
title: Reset the counter
track: change
clients: [web, ios, android]
---

# Reset the counter

## Goal
People count the same thing several times a day and want to start over in one tap.

## Scope
- In: a Reset action on the Counter screen.
- Out: undo; resetting on the server (Reset doesn't save).

## Behaviour
- Reset sets the count back to 0 and clears any error.
- Reset doesn't save; the user saves as usual.

## Data and dependencies
- None new.

## Per-client notes
- Every client: the rule lives in Core.

## Acceptance criteria
- [ ] From any count, Reset brings it to 0.
- [ ] Reset clears an error that was showing.
- [ ] Reset doesn't call the server.
