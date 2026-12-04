## Platform notes: Android
- Invoke the `android:reflex-android` skill: `:core` and `:cli` are plain Kotlin/JVM modules in `android/`, Compose screens in `:app`.
- Build and test with the Gradle wrapper: `android/gradlew -p android :core:test :cli:installDist`. `:app` needs the Android SDK; if it isn't installed, say so in your report.
