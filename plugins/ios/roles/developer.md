## Platform notes: iOS
- Invoke the `ios:reflex-ios` skill: Core and the CLI are one Swift package in `ios/` (Foundation only in Core), SwiftUI views in the app target.
- Build and test Core and the CLI with `swift build --package-path ios` and `swift test --package-path ios`. The app target needs Xcode (`xcodebuild`); if it isn't installed, say so in your report.
