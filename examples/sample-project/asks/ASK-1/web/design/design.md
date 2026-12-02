---
client: web
approved: true
mockups:
  - "share-dialog.html"
---

# Design: share a list by link (web)

## Screens
- **Share dialog**, opened from the list's toolbar: the link in a read-only field, **Copy link**, **Revoke link**, and a line saying when it expires.
- **Read-only list page**: list title, items, and a small "Shared with you" note. No editing controls.

## States
- Copying shows "Copied" on the button for 2 seconds.
- Revoking asks for confirmation, then shows "Link revoked" and a **Create new link** button.

## Accessibility
- The dialog traps focus and closes on Escape. The copy confirmation is announced through a live region.

## Mockups
- [share-dialog.html](share-dialog.html)
