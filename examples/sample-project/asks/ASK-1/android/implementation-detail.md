---
client: android
steps: 3
---

# Implementation detail: share a list by link (Android)

## Summary
A share bottom sheet on the list screen, backed by the same share-link API as web.

## Affected code
- `android/app/src/main/java/app/lists/ListScreen.kt`, new `share/ShareSheet.kt`, `data/ShareRepository.kt`.

## Steps
1. `ShareRepository` with create, revoke and fetch calls.
2. `ShareSheet` composable: link, Copy, Share via…, Revoke with a confirmation dialog.
3. Tests: repository unit tests and a Compose UI test for the sheet.

## Tests to add
- Repository: maps 410 to an expired state.
- UI: copy shows a snackbar; revoke asks first.

## Risks
- Builds need an Android SDK on the machine running the Developer.
