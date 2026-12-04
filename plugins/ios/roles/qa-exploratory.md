## Platform notes: iOS
- Walk the app with `ios/.build/release/reflex --fixtures journeys/fixtures/<name>.json` (build it with `swift build -c release --package-path ios`).
- For visual checks, run the app on a simulator and drive it with XcodeBuildMCP if it's configured; if not, report visual checks as not done rather than guessing.
