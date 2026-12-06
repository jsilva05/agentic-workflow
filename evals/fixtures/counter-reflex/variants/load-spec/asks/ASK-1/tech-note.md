---
title: Show the saved count at launch
track: change
clients: [web, ios, android]
---

# Show the saved count at launch

## Goal
People expect the counter to open where they left it on any device.

## Behaviour
- At launch the app asks the server for the saved count (`GET /counter`, answers `{ "count": <n> }`) and shows it. While it loads, `loading` is true and the count is 0.
- If loading fails, the count stays 0 and the error says exactly "Couldn't load your count."

## Acceptance criteria
- [ ] A launch with a saved count of 7 shows 7 once loaded.
- [ ] A failed load shows 0 and "Couldn't load your count."
