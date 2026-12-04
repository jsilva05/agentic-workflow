---
name: reflex-ios
description: >-
  How the Reflex architecture is built on iOS - a Swift package whose Core imports Foundation only, Elm-style ViewModels on the main actor, introspection nodes, a macOS CLI executable, and SwiftUI views bound through an @Observable wrapper. Use it whenever you write, plan, review or test iOS code in an app built with this toolkit: adding a screen, a ViewModel, a service, a fixture, a SwiftUI view, the CLI, or setting up ios/ from scratch. Read the core `reflex` skill first for the architecture and protocol.
---

# Reflex on iOS

The architecture and protocol are in the `reflex` skill; this is how they look in Swift. Templates for every piece are in `references/code.md`.

## Modules

```
ios/
  Package.swift        one package: library "Core", executable "reflex" (the CLI)
  Core/Sources/        Foundation only: no UIKit, SwiftUI, Combine or device APIs
  Core/Tests/          Swift Testing, for tricky reducers and primitives
  CLI/Sources/         the CLI host: builds Core with fixtures, speaks the protocol
  App/                 the Xcode app target: SwiftUI views; depends on the Core library
```

- **Core builds on macOS with `swift build`.** That's the guard: if Core needs an import that doesn't exist on macOS, it belongs behind a protocol, with the real implementation in `App/`.
- Core is Swift 6 with strict concurrency. ViewModels and nodes are `@MainActor`; services are `Sendable` protocols.
- The CLI and Core's tests need only the Command Line Tools. The app target needs Xcode.

## A screen

For a screen `InventoryDetail` there are three files, always the same shape:

| File | In |
| --- | --- |
| `Core/Sources/Screens/InventoryDetail/InventoryDetailViewModel.swift` | `State` (struct), `Action` and `Message` (enums), the ViewModel with `update` |
| `Core/Sources/Screens/InventoryDetail/InventoryDetailViewModel+Introspection.swift` | the node: name, `reflexJSON(state)`, every action |
| `App/Screens/InventoryDetailView.swift` | reads `model.state`, calls `model.send` |

- `update` switches exhaustively over `Wrapped<Action, Message>`, so a new case that isn't handled fails to compile. It returns `(State, [Effect])`; effects are async closures that call services and send messages back.
- `State` is a plain struct. Its JSON comes from `reflexJSON`, which writes `nil` as `null` (JSONEncoder would drop it and break parity with web and Android).
- Action inputs are small `Decodable` structs decoded with `decodeInput`, with a hand-written JSON Schema next to them.
- The node lists every action, always. No `if`.

## SwiftUI binding

`Observed<State, Action, Message>` (in `App/Reflex/`) is an `@Observable` wrapper that mirrors a ViewModel's state, so SwiftUI re-renders on change. A view:
- gets its ViewModel from the navigator, never constructs one;
- reads `model.state` and calls `model.send(...)`;
- keeps only purely visual state of its own (focus, a scroll position). Anything a test could check is in `State`.

## Services and fixtures

Each external capability is a protocol in `Core/Sources/Services/` (`HttpClient`, `Storage`, `Clock`, `Flags`, plus the app's own like `ProductsService`, written against `HttpClient`). The real implementations (URLSession, Keychain, UserDefaults) live in `App/Platform/`; fixture ones live in `CLI/Sources/` and read the fixture file. `AppRoot` takes them all in its initializer.

## Verifying your work

- `swift build --package-path ios` and `swift test --package-path ios`. With only the Command Line Tools (no Xcode), the first `swift test` after a clean build can fail with "plugin for module 'TestingMacros' not found": that's the toolchain, not your code. Run it again; the second, incremental run works.
- `swift build -c release --package-path ios`, then `ios/.build/release/reflex --fixtures journeys/fixtures/<name>.json` and `ls` / `do ...` to walk the screen.
- `bun run --cwd journeys test:ios` for the journeys.
- `xcodebuild -scheme App -destination 'platform=iOS Simulator,name=iPhone 17' build` when Xcode is installed and the task touches views.

## Setting up ios/ from scratch

When `ios/` doesn't exist, create `Package.swift`, then Core (`ViewModel`, `Node` with `reflexJSON` and `decodeInput`, `Stack`, `AppRoot`, service protocols), then the CLI (`main.swift`, fixture services), from `references/code.md`. Check `reflex` answers `ls` before adding the first screen. The Xcode app target comes last and needs Xcode.
