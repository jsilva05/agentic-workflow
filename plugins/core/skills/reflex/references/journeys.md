# Journey tests

Journeys are written once in `journeys/` (TypeScript on Bun's test runner) and run against each platform's CLI. They see exactly what a view sees: the focused node's state and actions. No pixels, no internals, no mocks: real ViewModels, services and navigation, with fixtures at the edges.

## Running

```
bun run --cwd journeys test:web                  # one platform (test:web, test:ios, test:android)
bun run --cwd journeys test:ios inventory        # one file, by name
bun run --cwd journeys parity                    # every platform in turn; fails if any fails
```
Build the iOS and Android CLIs first (see `protocol.md`); `parity` does it for you. The scripts set `REFLEX_PLATFORM` themselves: run them as shown rather than prefixing an environment variable, which headless roles' permissions don't allow.

`journeys/package.json`:
```json
{
  "name": "journeys",
  "private": true,
  "type": "module",
  "scripts": {
    "test:web": "REFLEX_PLATFORM=web bun test",
    "test:ios": "swift build -c release --package-path ../ios && REFLEX_PLATFORM=ios bun test",
    "test:android": "../android/gradlew -p ../android -q :cli:installDist && REFLEX_PLATFORM=android bun test",
    "parity": "bun run test:web && bun run test:ios && bun run test:android"
  }
}
```

## The SDK (`journeys/sdk.ts`)

```ts
import { journey } from "./sdk";

journey("adjusting stock on a product", { fixtures: "inventory-basic" }, async (app) => {
  await app.precondition("InventoryList");
  await app.act("Open", { productId: "42" }, (s) => s.title === "Blue mug");

  await app.precondition("InventoryDetail");
  await app.act("Increment", undefined, (s) => s.quantity === 4);
  await app.act("SetQuantity", { quantity: 0 }, (s) => s.quantity === 0 && s.canDecrement === false);
  await app.act("Decrement", undefined, (s) => s.quantity === 0); // nothing happens at zero

  await app.act("GoBack");
  await app.precondition("InventoryList", (s) => s.items[0].stock === 0);
});
```

- `journey(title, { fixtures }, fn)`: starts a CLI session for `REFLEX_PLATFORM` with `journeys/fixtures/<fixtures>.json`, ends it afterwards.
- `app.precondition(screen, expect?)`: waits until the focused node is `screen` (and `expect(state)` holds). Use it at every screen change, so a failure says where the user was.
- `app.act(action, input?, expect?)`: sends the action, then waits until `expect(state)` holds on the focused node.
- Both poll for up to 2 seconds, then fail with **the last state seen**: the failure message names the step, the action, what was expected and what was there. That's what lets an agent find the cause without a debugger.
- `app.ls()` returns the raw focused node for anything the helpers don't cover.
- A `network_blocked` error anywhere fails the journey.

There are no sleeps and no "wait for element" helpers.

## Writing journeys

- **One file per feature**, named after it (`inventory.test.ts`). **One `journey` per user flow**, named for what the user does ("adjusting stock on a product"). Fold the steps of a flow into one journey; write a separate journey only when the fixtures differ (e.g. "saving fails when the server is down").
- **Test what the spec says**, through state a user could see. Never assert on internals.
- **Every acceptance criterion maps to at least one journey step.** Name the criterion in a comment above the step when it isn't obvious.
- **Fixtures:** one file per situation, named for it (`inventory-basic`, `inventory-save-fails`). Reuse an existing fixture when the situation is the same.
- A journey must pass on every platform before the feature is done. If it can only pass on one, the platforms disagree: that's a bug in one of them, or a contract that isn't precise enough.
