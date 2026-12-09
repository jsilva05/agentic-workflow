---
title: <short title, max 80 characters>
track: <full | change | fix>
clients: [<client ids this ask touches, e.g. web, android>]
# false while the user reviews the draft; true once they agree (the orchestrator then ends the session for you).
approved: false
# Only when you update the note for a change to an existing ask (you'll be told the iteration):
# for each client the change affects, the earliest stage it must redo: design, analysis or implementation.
# restartFrom:
#   web: "implementation"
---

# <title>

## Goal
<What the user wants and why, in 2–3 sentences.>

## Scope
- In: <what is included>
- Out: <what is explicitly not included>

## Behaviour
<How it should work, including edge cases and error states. Numbered steps for flows.>

## Data and dependencies
<APIs, services, data models, permissions, third parties.>

## Per-client notes
<Only differences between clients, if any.>

## Acceptance criteria
- [ ] <testable statement>

## Open questions
<Anything the user left open. "None" if nothing.>
