---
client: android
approved: true
mockups:
  - "share-sheet.html"
---

# Design: share a list by link (Android)

## Screens
- **Share** in the list's overflow menu opens a bottom sheet with the link, **Copy**, **Share via…** (system share sheet) and **Revoke**.

## States
- Copy shows a snackbar "Link copied". Revoke asks for confirmation in a dialog.

## Accessibility
- Every action has a content description; the sheet is reachable with TalkBack and closes with Back.

## Mockups
- [share-sheet.html](share-sheet.html)
