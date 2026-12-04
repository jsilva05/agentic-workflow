## Platform notes: web
- Journeys: `bun run --cwd journeys test:web`. Core unit tests: `bun test` in `web/core`.
- A browser test (Playwright, with the **webapp-testing** skill) only for the few checks that need the real page, such as a layout rule.
