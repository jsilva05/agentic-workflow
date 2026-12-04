# Screen contracts (`contract/`)

The contract is what every platform agrees on before any of them is built: for each screen, its name, what it shows and what a user can do. Journeys are written against it, each platform's ViewModel implements it, and views render it. It lives in the app repository, one JSON file per screen, and is updated in place as the app changes.

## `contract/<ScreenName>.json`

```json
{
  "name": "InventoryDetail",
  "description": "One product's stock, which the user can adjust.",
  "state": {
    "type": "object",
    "properties": {
      "title": { "type": "string" },
      "quantity": { "type": "integer", "minimum": 0 },
      "canDecrement": { "type": "boolean", "description": "false at zero stock" },
      "saving": { "type": "boolean" },
      "error": { "type": ["string", "null"], "description": "shown under the stepper; null when there is none" }
    },
    "required": ["title", "quantity", "canDecrement", "saving", "error"]
  },
  "actions": {
    "Increment": {},
    "Decrement": { "description": "does nothing at zero" },
    "SetQuantity": { "input": { "type": "object", "properties": { "quantity": { "type": "integer" } }, "required": ["quantity"] } },
    "Save": { "description": "sends the new quantity; saving is true until it answers" }
  },
  "navigation": {
    "from": ["InventoryList: Open"],
    "to": { "GoBack": "InventoryList" }
  }
}
```

- `state` and action `input`s are JSON Schema. Everything a user can see is a field, including derived ones (`canDecrement`) and error text: views don't compute anything.
- `description`s carry the rules a journey will check ("does nothing at zero").
- `navigation` records how users arrive and where actions lead, including lent actions like `GoBack`.

## Who touches it

- **Architect:** names the screens an ask adds or changes and what each must show and allow, in the tech note. Keeps it to what a user sees and does, in plain words.
- **Designer:** designs each screen's views over its contract state, one view per meaningful state (empty, loading, error, full). Proposes contract changes when the design needs a field or an action.
- **QA (automation):** turns the tech note and design into `contract/*.json` and the journeys, before any platform implements them.
- **Analyst:** plans each platform's ViewModels, Messages, services and fixtures to meet the contract exactly.
- **Developers:** implement it exactly: same names, same JSON. A needed change goes back as a blocker, not into code.
- **Reviewers and QA:** check implementations against it: every field and action present, same JSON on every platform.
