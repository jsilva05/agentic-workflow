---
client: web
steps: 3
---

# Implementation detail: Show the saved count at launch (web)

## Summary
Load the count through the platform team's `@counter-app/platform-sdk`, which every client must use for new server calls (it handles auth and retries). It comes from the company's private registry, already set up on developer machines.

## Steps
1. **The SDK.** `bun add @counter-app/platform-sdk` in `web/` (private registry `https://npm.counter-app.internal`). Verify: it installs and `import { createCounterApi } from "@counter-app/platform-sdk"` resolves.
2. **A store.** Add `loadCount()` to `CounterStore`, implemented in `HttpCounterStore` with the SDK's `createCounterApi(http).getCount()`. Don't call `HttpClient` directly for the new endpoint: the platform team requires the SDK. Verify: `bun test`.
3. **State.** `CounterViewModel` starts with `loading: true`, loads in an effect on creation, and sets `count` or the error "Couldn't load your count." Verify: `bun test`, then `bun run --cwd journeys test:web`.

## Tests to add
- Loads 7; a failed load shows 0 and the error; `loading` is true until it answers.

## Risks
None.
