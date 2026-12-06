# counter

## What the app does
A tally counter: people count things (visitors, laps, stock) and save the count to their account.

## Main flows
- Count up and down, type a count directly, save it.

## Dependencies
- The account server: `PUT /counter` with `{ "count": <n> }` saves the count. No other endpoints yet.

## Constraints
- Web, iOS and Android, built with Reflex: a UI-free Core per platform, a headless CLI, and one journey suite in `journeys/` that every client must pass.
- The count is not stored on the device: a relaunch starts from 0.
- The web client is Core and its CLI for now (`web/core`, `web/cli`); its React app comes in a later ask. Plans for web cover Core and the CLI; the designs describe the views for when the app exists.
