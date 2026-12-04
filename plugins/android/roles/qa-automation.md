## Platform notes: Android
- Journeys: `bun run --cwd journeys test:android` (it builds the CLI). Core unit tests: `android/gradlew -p android :core:test`.
- Compose UI tests only for the few checks that need the real UI, and only when an emulator is available.
