---
client: web
approved: true
mockups: []
---

# Design: Reset the counter (web)

## Screens
### Counter
- A "Reset" text button next to Save.
- **Reset is disabled at 0** (nothing to reset).
- **Pressing Reset asks first:** a confirmation dialog "Reset the counter to 0?" with "Cancel" and "Reset". Cancel closes it and keeps the count; Reset sets the count to 0 and closes it.

## States
- Default, at zero (Reset disabled), confirming (dialog open).

## Accessibility
- The dialog takes focus on open and returns it to the Reset button on close. Escape cancels.
