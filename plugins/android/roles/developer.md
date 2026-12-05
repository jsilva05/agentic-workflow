## Platform notes: Android
- Invoke the `android:reflex-android` skill: `:core` and `:cli` are plain Kotlin/JVM modules in `android/`, Compose screens in `:app`.
- Build and test with the Gradle wrapper: `android/gradlew -p android :core:test :cli:installDist`. Then build the screens with `android/gradlew -p android :app:assembleDebug :app:lintDebug`. Don't check for the SDK first; only a Gradle error such as "SDK location not found" means it's missing, and only then report `:app` as blocked. No emulator is needed.
