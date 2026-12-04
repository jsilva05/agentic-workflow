## Platform notes: iOS
- Journeys: `bun run --cwd journeys test:ios` (it builds the CLI). Core unit tests: `swift test --package-path ios` (Swift Testing).
- XCUITest only for the few checks that need the real UI, and only when Xcode and a simulator are available.
