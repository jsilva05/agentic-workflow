# agentic-workflow

An orchestrator that runs a team of Claude Code roles (Architect, Designer, Analyst, Developers, Reviewers, QA) on any project. Each role runs in a fresh Claude Code process and only sees the deliverables of earlier stages.

> Status: step 1 of the build — repo skeleton and shared formats. The commands below are stubs except `validate`.

## Pieces
| Piece | Where |
| --- | --- |
| `orchestrator` CLI | `src/` |
| Shared formats (config, asks, events) | `src/formats/` |
| Role plugins | `plugins/` (marketplace in `.claude-plugin/`) |

## In a project
```
my-app/
  .agentic/
    config.json      # clients, paths, model overrides, toolkit version
    overview.md      # what the app does; kept up to date by the Architect
    roles/<role>.md  # optional per-project rules for a role
  asks/
    ASK-1/
      ask.json       # current state
      events.jsonl   # full history, append-only
      decisions.md
      tech-note.md
      web/
        design/
        implementation-detail.md
        reviews/round-1-reviewer-a.md
        qa/round-1-automation.md
```

## Development
```
npm install
npm test
npm run dev -- validate examples/sample-project
```
