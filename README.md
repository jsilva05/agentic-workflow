# agentic-workflow

An orchestrator that runs a team of Claude Code roles (Architect, Designer, Analyst, Developers, Reviewers, QA) on any project. Each role runs in a fresh Claude Code process and only sees the deliverables of earlier stages.

> Status: step 4 of the build. Asks run through intake, design, analysis and implementation; review and QA come next. Working commands: `init`, `new`, `run`, `status`, `validate`.

## Pieces
| Piece | Where |
| --- | --- |
| `orchestrator` CLI | `src/` |
| Shared formats (config, asks, events) | `src/formats/` |
| Role plugins | `plugins/` (marketplace in `.claude-plugin/`) |

## Set up a project
```
npm install -g github:jsilva05/agentic-workflow
cd my-app
orchestrator init                         # interactive
orchestrator init --client web --client android=apps/android
```

`init` also enables Anthropic's `design` and `engineering` plugins and `example-skills`, which the roles use (code-review, design-critique, accessibility-review, ux-copy, design-handoff, system-design, testing-strategy, frontend-design, webapp-testing). Skip them with `--no-companions`. The first time Claude Code opens the project it asks you to trust and install these plugins.

## Start an ask
```
orchestrator new "Let users share a list by link"   # opens the Architect in Claude Code
orchestrator status                                 # all asks
orchestrator status ASK-1                           # one ask, with its history
orchestrator run ASK-1                              # resume, retrying blocked stages
orchestrator new "..." --stop-after intake          # stop after a given stage
orchestrator new "..." --runner stub                # try the flow without Claude
```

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
        design/design.md + mockups
        implementation-detail.md
        dev/round-1.md
        reviews/round-1-reviewer-a.md
        qa/round-1-automation.md
```

## Development
```
npm install
npm test
npm run dev -- validate examples/sample-project
```
