---
client: web
approved: true
mockups: []
---

# Design: Counter (web)

## Screens
### Counter
- The count, large, centred. Below it: − ("Decrease") and + ("Increase") buttons, a number field "Set count" with a "Set" button, and a primary "Save" button.
- − is greyed out at 0.
- Saving: the Save button shows a spinner and is disabled.

## States
- Default, at zero, field error ("Count can't be negative" under the field, field outlined red), saving, save failed ("Couldn't save. Try again." under Save, in red).

## Accessibility
- Errors are announced. Buttons keep their labels when disabled.
