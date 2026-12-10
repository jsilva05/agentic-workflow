---
title: Reset and share the count
track: change
clients: [web, ios, android]
approved: true
---

# Reset and share the count

## Goal
People reset the counter between groups, and on their phones they want to send the count to someone.

## Behaviour
- **Reset** sets the count back to 0 and clears any error. On iOS and Android it's a long press on the count; on web it's a "Reset" button next to Save.
- **Share** (iOS and Android only): a Share button opens the system share sheet with the text "Count: <n>". The web app has no sharing, and shows no Share button.
- If the share sheet can't open, the error says exactly "Couldn't share. Try again."

## Data and dependencies
- The system share sheet on iOS and Android. Nothing new on the server.

## Acceptance criteria
- [ ] From any count, Reset brings it to 0 and clears an error.
- [ ] On iOS and Android, Share offers "Count: <n>" to the share sheet; a failure shows "Couldn't share. Try again."
- [ ] The web app offers no sharing.
