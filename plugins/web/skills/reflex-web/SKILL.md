---
name: reflex-web
description: >-
  How the Reflex architecture is built on the web - a TypeScript Core with no DOM, Elm-style ViewModels, introspection nodes, a Bun CLI host, and React views bound with a hook. Use it whenever you write, plan, review or test web code in an app built with this toolkit: adding a screen, a ViewModel, a service, a fixture, a React view, the CLI, or setting up web/ from scratch. Read the core `reflex` skill first for the architecture and protocol.
---

# Reflex on the web

The architecture and protocol are in the `reflex` skill; this is how they look in TypeScript. Templates for every piece are in `references/code.md`.

## Modules

```
web/
  core/   package.json "@app/core"   TypeScript, no DOM, no React. Runs on Bun.
  app/    package.json "@app/web"    React + Vite. Depends on @app/core.
  cli/    main.ts                    Bun host: builds Core with fixtures, speaks the protocol.
  package.json                       Bun workspaces: core, app
```

- **Core can't see the DOM.** `web/core/tsconfig.json` has `"lib": ["ES2023"]` and `"types": []`, so `window`, `document`, `fetch`'s DOM types or `localStorage` don't typecheck in Core. That compile error is the guard; don't add "DOM" to fix it, add a service protocol.
- Core imports nothing from `app/` or `cli/`, and no UI library.
- Bun runs Core, the CLI and Core's unit tests (`bun test`). Vite builds the app.

## A screen

For a screen `InventoryDetail` there are four files, always the same shape (templates in `references/code.md`):

| File | In |
| --- | --- |
| `core/src/screens/inventory-detail/InventoryDetailViewModel.ts` | Core: `State`, `Action`, `Message`, `update`, effects |
| `core/src/screens/inventory-detail/InventoryDetailNode.ts` | Core: the introspection node (name, state as JSON, actions) |
| `app/src/screens/InventoryDetailView.tsx` | App: reads `state`, calls `send` |
| `core/src/screens/inventory-detail/InventoryDetailViewModel.test.ts` | Core: only for tricky reducer logic; behaviour is covered by journeys |

- `Action` and `Message` are discriminated unions (`{ type: "SetQuantity"; quantity: number }`), with an exhaustive `switch` in `update` (a `never` check at the end), so a new action that isn't handled fails to compile.
- `update` is a pure function: `(state, message) => [newState, effects]`. Effects are functions run by the base class that call services and send `Message`s back. Nothing else mutates state.
- The node lists every action from the `Action` union, with input schemas written next to the action type. It has no `if`.

## React binding

`app/src/reflex/useViewModel.ts` subscribes a component to a ViewModel with `useSyncExternalStore`, so a view re-renders when state changes and does nothing else. A view:
- gets its ViewModel from the navigator (via props or context), never constructs one;
- reads `state` and calls `vm.send({ type: ... })`;
- holds no state of its own except purely visual details (focus, an open menu). Anything a test might check is in `State`.

## Services and fixtures

Each external capability is an interface in `core/src/services/` (`HttpClient`, `Storage`, `Clock`, `Flags`, plus the app's own, like `ProductsService`). Two implementations: a real one in `app/src/platform/` (uses `fetch`, `localStorage`) and a fixture one in `cli/fixtures/` that reads the fixture file. The app root takes them all in its constructor: `new AppRoot({ http, storage, clock, flags })`.

## Verifying your work

- `bun test` in `web/core` for unit tests; `bunx tsc -p web/core --noEmit` and `-p web/app` to typecheck.
- `bun web/cli/main.ts --fixtures journeys/fixtures/<name>.json`, then `ls` and `do ...`, to walk the screen you built.
- `bun run --cwd journeys test:web` for the journeys.
- `bun run --cwd web/app build` to check the app builds; look at it with `bun run --cwd web/app dev` when the task needs a visual check.

## Setting up web/ from scratch

When `web/` doesn't exist yet, create it from `references/code.md` in this order: workspace `package.json`, `core/` (base `ViewModel`, node types, `AppRoot`, `StackNavigator`, service interfaces), `cli/` (protocol host, fixture services), then `app/` (Vite + React, `useViewModel`, real services). Check `bun web/cli/main.ts` answers `ls` before adding the first screen.
