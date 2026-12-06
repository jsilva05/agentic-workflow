---
client: web
approved: true
mockups: []
---

# Design: Cap the counter (iteration 2) (web)

## Screens
### Counter
- The count, large, centred. Below it: − and + buttons, a number field "Set count" with a "Set" button, "Fill" (sets the maximum) and "Save".
- **At 20:** the + button is greyed out (disabled, not hidden) and a notice appears under the count in the muted text colour: "Maximum reached".
- **Typing above 20:** the field turns red and the error under it reads "The maximum is 20"; the count doesn't change.

## States
- Default (0–19), at maximum (20), field error, saving, save failed ("Couldn't save. Try again." under Save).

## Accessibility
- The notice is announced politely when it appears. The disabled + button keeps its label "Increase".
