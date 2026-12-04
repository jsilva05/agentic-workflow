# Reflex CLI protocol

Every platform's CLI speaks exactly this, so the journey SDK and an agent at a terminal work the same against web, iOS and Android. It is deliberately plain: no colours, no prompts, no TUI.

## Starting a session

```
<platform cli> --fixtures journeys/fixtures/<name>.json
```

The CLI builds the app root with fixture services from that file, then reads **one command per line on stdin** and writes **one JSON object per line on stdout**. Logs go to stderr, never stdout. EOF or `quit` ends the session.

| Platform | Command (from the repo root) |
| --- | --- |
| web | `bun web/cli/main.ts` |
| ios | `ios/.build/release/reflex` (built with `swift build -c release --package-path ios`) |
| android | `android/cli/build/install/cli/bin/cli` (built with `android/gradlew -p android :cli:installDist`) |

## Commands

| Command | Does |
| --- | --- |
| `ls` | Returns the focused node. |
| `do <Action> [json]` | Sends one action to the focused node (or one lent by an ancestor). `json` is the action's input, when it has one. Returns the focused node right after the action's `update`, **before any effect runs** (so `saving: true` is visible). Hosts must not yield or wait before answering, or platforms would disagree. |
| `tree` | Returns the whole node tree, root first. For debugging. |
| `settle` | Waits until no effect is running, then returns the focused node. |
| `restart` | Quits and relaunches the app: builds a new app root with **the same fixture services**, so whatever the app stored (through its storage service) is still there, as after a real relaunch. Returns the focused node. Use it to test persistence. |
| `quit` | Ends the session. |

## Responses

Success:
```json
{"ok":true,"path":["App","Tabs","InventoryList","InventoryDetail"],"node":{"name":"InventoryDetail","state":{...},"actions":[...]},"lent":[{"name":"GoBack","from":"Stack"}]}
```
- `path`: node names from the root to the focused node.
- `node`: the focused node (for `tree`: `"tree"` with the full nested node instead).
- `lent`: actions ancestors lend to the focused node.

Failure (the session continues):
```json
{"ok":false,"error":{"code":"unknown_action","message":"Checkout is not available on InventoryDetail","available":["Increment","Decrement","SetQuantity","GoBack"]}}
```
Codes: `unknown_command`, `unknown_action`, `invalid_input` (input doesn't match the action's schema; `message` says which field), `effect_failed`, `network_blocked`.

**Network attempts.** If anything in Core tries the real network during a session, the CLI writes `{"ok":false,"error":{"code":"network_blocked","message":"GET https://..."}}` on the next response and the journey SDK fails the test, even if the app handled the error.

## The node

```json
{
  "name": "InventoryDetail",
  "state": { },
  "actions": [ { "name": "Increment" }, { "name": "SetQuantity", "input": { "type": "object", "properties": {}, "required": [] } } ],
  "child": { }
}
```
- `name`: a stable screen identifier, PascalCase, the same on every platform. It matches the file name in `contract/`.
- `state`: the ViewModel's state as JSON. Keys are camelCase; dates are ISO-8601 strings; money is `{ "amount": "12.50", "currency": "EUR" }`; optional values are `null`, never missing. Every platform must produce **the same JSON** for the same situation: that's what makes one journey pass everywhere.
- `actions`: every action, always, in declaration order. `input` is a JSON Schema (object) for actions that take one, generated from the input type where the platform allows it.
- `child`: the next node down, or absent at a leaf. The CLI follows it to find the focused node.

## Fixture files

`journeys/fixtures/<name>.json`, shared by all platforms:

```json
{
  "clock": "2026-12-01T09:00:00Z",
  "flags": { "newCheckout": false },
  "storage": { "session": { "userId": "u1" } },
  "http": [
    { "method": "GET", "path": "/products/42", "status": 200, "body": { "id": "42", "title": "Blue mug", "stock": 3 } },
    { "method": "PATCH", "path": "/products/42", "status": 500, "body": { "error": "unavailable" } }
  ]
}
```
- `clock`: what the clock service returns; it doesn't move unless a journey says so.
- `flags`, `storage`: what those services start with.
- `http`: canned responses, matched by method and path in order; a request with no match is a `network_blocked` error.
- Projects add top-level keys for their own services (e.g. `"camera"`), read by that service's fixture implementation on every platform.
