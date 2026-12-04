## Platform notes: Android
- Walk the app with `android/cli/build/install/cli/bin/cli --fixtures journeys/fixtures/<name>.json` (build it with `android/gradlew -p android :cli:installDist`).
- For visual checks, install a debug build on an emulator and drive it with a mobile automation MCP server (e.g. mobile-mcp) if one is configured; if not, report visual checks as not done rather than guessing.
