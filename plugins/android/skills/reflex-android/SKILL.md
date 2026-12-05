---
name: reflex-android
description: >-
  How the Reflex architecture is built on Android - a pure Kotlin/JVM core module with no android.* imports, Elm-style ViewModels over StateFlow, introspection nodes with kotlinx.serialization, a JVM CLI application, and Compose screens that collect state. Use it whenever you write, plan, review or test Android code in an app built with this toolkit: adding a screen, a ViewModel, a service, a fixture, a Compose screen, the CLI, or setting up android/ from scratch. Read the core `reflex` skill first for the architecture and protocol.
---

# Reflex on Android

The architecture and protocol are in the `reflex` skill; this is how they look in Kotlin. Templates for every piece are in `references/code.md`.

## Modules

```
android/
  settings.gradle.kts, build.gradle.kts, gradle/libs.versions.toml
  core/   Kotlin/JVM (kotlin("jvm")): no android.*, no androidx.*. Coroutines + kotlinx.serialization.
  cli/    Kotlin/JVM application: builds Core with fixtures, speaks the protocol.
  app/    the Android app (Compose); depends on :core.
```

- **`:core` is a plain JVM module.** That's the guard: an `android.*` or `androidx.*` import doesn't compile there. If Core needs a device capability, declare an interface in Core and implement it in `:app`.
- Core and the CLI need a JDK (21) and Gradle only; `:app` needs the Android SDK, which Gradle finds through `ANDROID_HOME` (already set in your environment when it's installed). Don't try to confirm the SDK by listing its folder or printing variables: those may be refused, and a refusal says nothing about the SDK. Build `:app` and let Gradle answer. Only an error like "SDK location not found" means the SDK is missing: then leave `:app` out of `settings.gradle.kts` and report it as a blocker.
- `gradlew` finds the JDK through `JAVA_HOME` (or `java` on the PATH). If it says "Unable to locate a Java Runtime", that's the machine's setup, not your code: report it as a blocker naming `JAVA_HOME`, rather than working around it.
- Use the version catalog; Renovate keeps versions current.

## A screen

For a screen `InventoryDetail` there are three files, always the same shape:

| File | In |
| --- | --- |
| `core/src/main/kotlin/core/screens/inventorydetail/InventoryDetailViewModel.kt` | `@Serializable` state data class, `Action` and `Message` sealed interfaces, the ViewModel with `update` |
| `core/src/main/kotlin/core/screens/inventorydetail/InventoryDetailNode.kt` | the node: name, state via `ReflexJson`, every action |
| `app/src/main/kotlin/app/screens/InventoryDetailScreen.kt` | collects `vm.state`, calls `vm.send` |

- `update` is an exhaustive `when` over `Wrapped<Action, Message>` (sealed), so an unhandled case fails to compile. It returns `state to effects`; effects are suspend lambdas that call services and send messages back.
- State JSON comes from `ReflexJson` (`explicitNulls = true`), so `null` fields are written, the same as web and iOS.
- Action inputs are small `@Serializable` classes decoded from the CLI's JSON, with a JSON Schema built next to them.
- The node lists every action, always. No `if`.
- The host passes a `CoroutineScope` to `AppRoot`: the app's main scope, or the CLI's single app thread. ViewModels launch effects in it.

## Compose binding

A screen takes its ViewModel as a parameter (from the navigator), collects `vm.state.collectAsState()`, and calls `vm.send(...)`. It holds only purely visual state (`remember` for focus, scroll). Anything a test could check is in the state class.

## Services and fixtures

Each external capability is an interface in `core/.../services/` (`HttpClient`, `Storage`, `Clock`, `Flags`, plus the app's own like `ProductsService`, written against `HttpClient`). Real implementations (OkHttp/Ktor, DataStore, Keystore) live in `:app`; fixture ones live in `:cli` and read the fixture file. `AppRoot` takes them all in its constructor.

## Verifying your work

- `android/gradlew -p android :core:test` for unit tests.
- `android/gradlew -p android :cli:installDist`, then `android/cli/build/install/cli/bin/cli --fixtures journeys/fixtures/<name>.json` and `ls` / `do ...` to walk the screen.
- `bun run --cwd journeys test:android` for the journeys.
- `android/gradlew -p android :app:assembleDebug :app:lintDebug` when the task touches screens. An emulator isn't needed: Core tests and the journeys cover behaviour, and QA does the visual checks. Write the Compose code, compile and lint it, and report anything you couldn't check by eye.

## Setting up android/ from scratch

When `android/` doesn't exist, create the version catalog, settings and root build, then `:core` (`ViewModel`, `Node` with `ReflexJson`, `Stack`, `AppRoot`, service interfaces), then `:cli` (`Main.kt`, fixture services), from `references/code.md`, and create the wrapper with `gradle -p android wrapper` (then use `android/gradlew -p android …` for everything else). Check the CLI answers `ls` before adding the first screen. `:app` comes last and needs the Android SDK.

Give `android/` a `.gitignore` with `build/`, `.gradle/`, `.kotlin/`, `local.properties`, `.idea/`, `*.iml` and `gradle/gradle-daemon-jvm.properties`. Android Studio writes that last file on sync and pins Gradle's daemon to its own JDK, which a build from the terminal may not have.
