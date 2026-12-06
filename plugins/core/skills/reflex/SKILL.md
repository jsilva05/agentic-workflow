---
name: reflex
description: >-
  The Reflex architecture every app built with this toolkit follows, on web, iOS and Android - a UI-free Core with Elm-style ViewModels, a JSON introspection contract per screen, a headless CLI (`ls` / `do`), and one set of journey tests that runs against every platform. Use this skill whenever you plan, design, build, review or test anything in an app, write or read a screen contract, write journey tests or fixtures, drive the app from the CLI, or decide where code belongs - even if the task doesn't say "Reflex". Pair it with the platform skill (reflex-web, reflex-ios, reflex-android) for code.
---

# Reflex

Reflex shapes an app so an agent can build, test and drive it **without rendering any UI**. It follows Shopify's architecture of the same name. Every app this toolkit builds uses it, on every client.

The whole design serves one goal: a fast, deterministic feedback loop, and one test suite that keeps the web, iOS and Android apps doing the same thing. The rule that follows from it: **share the test, not the code.** Each platform has its own native code; the journey tests are written once and run against all of them.

## The four pillars

1. **Core has no UI.** Everything except views lives in a Core module with no UI imports and nothing device-specific: ViewModels, services, navigation, persistence logic, deep links. Core declares a protocol for every platform capability it needs (storage, keychain, clock, network...) and receives implementations through constructors. Plain dependency inversion, no DI framework. That's why Core runs headless on macOS, the JVM or Bun.
2. **One ViewModel shape.** Every screen's ViewModel has `State`, `Action`, `Message`, one `update` and services in its constructor (below). Because it never varies, it can be repeated correctly hundreds of times.
3. **Introspection.** Each ViewModel is exposed as a node: its name, its state as JSON and the actions it accepts. Nodes form a tree from the app root through navigators to the screen on top.
4. **A CLI.** It hosts Core with fixtures and speaks a tiny line protocol: `ls` shows the focused screen, `do <Action> [json]` performs an action, exactly like a user would. Journey tests speak the same protocol, so one test file runs on every platform.

## Layout of an app repository

```
web/        core/ (TS, no DOM)   app/ (React + Vite)   cli/ (Bun host)
ios/        Core/ (SwiftPM)      App/ (SwiftUI)        CLI/ (SwiftPM executable)
android/    core/ (Kotlin/JVM)   app/ (Compose)        cli/ (Kotlin/JVM application)
journeys/   one Bun test suite, run against each platform's CLI
  fixtures/ JSON fixtures shared by all platforms
contract/   one JSON file per screen: name, state, actions (the shared contract)
```

**Dependencies point one way.** `app` and `cli` depend on `core`; `core` depends on nothing of theirs. A UI import in Core is a bug even if it compiles.

## The ViewModel

| Part | What it is |
| --- | --- |
| `State` | Everything the screen shows. The view reads it and nothing else. Plain data, serialisable to JSON. |
| `Action` | The public surface: everything a user (or the CLI) can ask for. An enum / sealed type, dispatched with `send(action)`. |
| `Message` | The internal surface: `viewAction(Action)` plus results coming back from services. Only the ViewModel sees these. |
| `update(state, message)` | The reducer: the **only** place state changes. Returns the new state and any effects (service calls) to run. |
| Services | Protocols for network, storage, clock... passed into the constructor, so the CLI can pass fixtures. |

Each case of `update` changes only the fields it's about and keeps the rest from the old state. Rebuilding the whole state from scratch quietly resets things that belong to something else: counting while a save is in flight must not make the screen say it stopped saving. The templates derive a new count with a helper (`counted`) that leaves `saving` alone.

The view's entire contract is: **read `state`, call `send(action)`.** It never calls another method on the ViewModel and never writes state. Validation, enabled/disabled rules, error text: all decided in `update`, all visible in `State`.

## The introspection node

```json
{
  "name": "InventoryDetail",
  "state": { "title": "Blue mug", "quantity": 3, "canDecrement": true, "error": null },
  "actions": [
    { "name": "Increment" },
    { "name": "Decrement" },
    { "name": "SetQuantity", "input": { "type": "object", "properties": { "quantity": { "type": "integer" } }, "required": ["quantity"] } }
  ]
}
```

Three rules, all non-negotiable:
- **If a user can see it, it's in `state`. If a user can do it, it's in `actions`.**
- **The node never repeats UI logic.** It lists every action, every time, with no conditionals. Whether `Decrement` does anything at zero is `update`'s decision, and the result shows up in `state` (`canDecrement: false`). An `if` in a node means a rule is in the wrong place.
- **Actions go through `send(action)` and nothing else.** The CLI can't do anything a view couldn't.

The app itself never calls the node code. Deleting it changes nothing in the app; you only lose the ability to drive it.

## Navigation is state

Navigators (tab, stack, modal) live in Core and are nodes too: the app root's child is a navigator, a navigator's child is the ViewModel of the route on top. The CLI focuses the deepest node, as a user only interacts with what's on top. Containers may lend a few actions to the focused child: a stack lends `GoBack`, tabs lend `SelectTab`. Pushing a screen is a state change, so the CLI can walk the whole app and follow deep links without creating a view.

## Fixtures and the network

Everything that comes from outside the process (HTTP responses, stored data, the clock, feature flags, biometrics) is a constructor argument. The CLI builds Core with **fixtures** from `journeys/fixtures/*.json`. Any real network request in a CLI session fails the test, even if the app recovers from it: every external dependency needs a fixture. Fixtures get big; that's fine, agents maintain them.

## Journey tests

Journeys are the bulk of an app's tests: business rules, validation, navigation, error handling, complete user flows. One file per journey, written once, run against `web`, `ios` and `android` (`REFLEX_PLATFORM`). A journey reads like a transcript: where the user is (`precondition`), what they did (`act`), what they saw (the expected state). Fold the steps of a flow into one test; split only when the fixtures differ. Below them: a few unit tests for primitives (formatters, parsers, the base ViewModel). Above them: a thin layer of real-build checks.

A feature isn't done on any platform until its journeys pass on **every** platform.

## Details

- `references/protocol.md`: the CLI line protocol, the node schema, errors, the fixture file format. Read it before building or changing a CLI host, the journey SDK, or a node.
- `references/journeys.md`: the journey SDK, how to write and name journeys and fixtures, and how to run them. Read it before writing or running journey tests.
- `references/sdk.md`: the SDK's code (`journeys/sdk.ts`, `package.json`) and an example journey. Copy it when an app has no `journeys/` yet.
- `references/contract.md`: the per-screen contract files in `contract/`. Read it when you define or change screens (Architect, Designer, Analyst) or check an implementation against them (reviewers, QA).
- The platform skills hold the code: `reflex-web`, `reflex-ios`, `reflex-android`.
