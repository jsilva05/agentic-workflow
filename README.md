# agentic-workflow

An orchestrator that runs a team of Claude Code roles (Architect, Designer, Analyst, Developers, Reviewers, QA) on any project. Each role runs in a fresh Claude Code process and only sees the deliverables of earlier stages.

> Status: step 7 of the build. Asks run end to end (intake, design, analysis, implementation, review and QA loops), can be reopened with a change, and their history is browsable in a local dashboard. Commands: `init`, `new`, `run`, `iterate`, `status`, `dashboard`, `validate`.

## Architecture of the apps it builds
Every app follows **Reflex**, Shopify's architecture for apps built by agents ([shopify.engineering/reflex](https://shopify.engineering/reflex)): a Core with no UI (Elm-style ViewModels, services behind protocols, navigation as state), a JSON contract per screen, a headless CLI (`ls`, `do <Action>`) that drives the app without a device, and **one journey test suite that runs against web, iOS and Android**. One repository per app: `web/` (TypeScript + React), `ios/` (Swift + SwiftUI), `android/` (Kotlin + Compose), `journeys/` (Bun), `contract/`. The roles learn it from four skills: `core:reflex` and one per platform.

## Pipeline
```
intake ─▶ design ─▶ journeys ─▶ analysis ─▶ implementation ─▶ gate ─▶ review ─▶ qa ─▶ parity ─▶ done
Architect  Designer   QA, once    Analyst    Developer, round N   ▲  Reviewers  explor.  all clients
           per client  per ask    per client per client           │  per client (opt.)   at once
                                                                   └─ any failure: back to the Developer
```
- **journeys** (once per ask, and again on every iteration): QA writes the screen contracts (`contract/`), journey tests and fixtures (`journeys/`) from the tech note and every client's design, before any client is planned. Every client waits for it.
- **gate**: after each Developer round, the orchestrator runs `bun run --cwd journeys test:<client>` itself. A failure goes straight back to the Developer with the output, before any reviewer is paid for.
- **parity**: once every client is ready, the orchestrator runs the journeys on all of them. A client that fails goes back to its Developer with the output; the others wait. The ask is done when they all pass.
- `change` skips design; `fix` also skips analysis. Gate and parity failures count toward `loops.maxRounds` like review findings.

## Pieces
| Piece | Where |
| --- | --- |
| `orchestrator` CLI | `src/` |
| Shared formats (config, asks, events) | `src/formats/` |
| Role plugins | `plugins/` (marketplace in `.claude-plugin/`) |

## Project settings (`.agentic/config.json`)
| Key | Default | What |
| --- | --- | --- |
| `models.<role>` | Pro profile (Opus for the Architect, Sonnet elsewhere) | Model per role |
| `loops.maxRounds` | 3 | Developer rounds before an ask escalates to you |
| `review.secondReviewer` | `full-track` | When reviewer B runs: `full-track`, `always`, `never` |
| `qa.exploratory` | `true` | Run exploratory QA per client after review. It walks the app through the CLI, so it needs no device; turn it off to save one role run per client per round |
| `clients.<id>.allowedTools` | none | Extra commands that client's roles may run, e.g. `["Bash(make *)"]` |

Headless roles have no one to approve a command, so they may only run read-only commands plus an allowlist: the client plugin's `plugins/<client>/permissions.json` (its build and test tools, e.g. `npm run *` for web) and `clients.<id>.allowedTools`. Rules use Claude Code's permission syntax and are passed with `--allowedTools`.

## Set up a project
```
bun install -g github:jsilva05/agentic-workflow   # needs Bun (brew install bun); puts orchestrator in ~/.bun/bin
cd my-app
orchestrator init                         # interactive
orchestrator init --client web --client android=apps/android
```

`init` also enables Anthropic's `design` and `engineering` plugins and `example-skills`, which the roles use (code-review, design-critique, accessibility-review, ux-copy, design-handoff, system-design, testing-strategy, frontend-design, webapp-testing). Skip them with `--no-companions`. `init` installs every plugin it enables with `claude plugin install --scope project`, because headless roles never get Claude Code's offer to install them. Pass `--no-install` to only write `.claude/settings.json`.

## Start an ask
```
orchestrator new "Let users share a list by link"   # opens the Architect in Claude Code
orchestrator status                                 # all asks
orchestrator status ASK-1                           # one ask, with its history
orchestrator run ASK-1                              # resume, retrying blocked stages
orchestrator new "..." --stop-after intake          # stop after a given stage
orchestrator new "..." --runner stub                # try the flow without Claude
orchestrator iterate ASK-1 "Links expire after 7 days"   # reopen an ask with a change
```

## Dashboard
```
orchestrator dashboard              # http://localhost:4317, updates while asks run
orchestrator dashboard --port 5000 -C path/to/project
```
One page per ask: where each client stands, a timeline per iteration (every role run with its model, time, cost, deliverables and commit), review and QA rounds with each report's verdict, cost and tokens by stage, role and iteration, and every deliverable rendered in place (Markdown, diffs, HTML mockups in a sandbox). It only reads the project, listens on 127.0.0.1, and needs no build step. Try it on the sample: `bun dev dashboard -C examples/sample-project`.

**Rendering.** `orchestrator render <files or URLs> [--widths 375,1280] [--dark]` screenshots pages in headless Chromium (Playwright) into `.agentic/renders/` (git-ignored), so roles look at what they built: the Designer checks every mockup at phone and desktop widths, in light and dark, before showing you; exploratory QA renders the running web app. Install the browser once per machine: `bunx playwright install chromium` in the toolkit folder.

**It starts by itself.** `orchestrator new`, `run` and `iterate` start this project's dashboard in the background (or reuse it if it's already up), open it in your default browser the first time, and print its link. The Designer points you there for its mockups, and a mockup's own links between states work inside the viewer. A background dashboard stops itself an hour after its last page closes. `--no-dashboard` skips it; so does a run outside a terminal (scripts, CI) or `AGENTIC_NO_DASHBOARD=1`.

`iterate` works on a finished ask or one in progress. The Architect updates the tech note in place and sets `restartFrom` per client: the earliest of design, analysis or implementation the change affects (a client never jumps ahead of where it is). Deliverables are updated in the same files, and rounds keep counting (round-3, round-4...), with `loops.maxRounds` applying per iteration. Reviewers see only the iteration's diff.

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
        reviews/round-1.diff + round-1-reviewer-a.md
        qa/round-1-automation.md
```

## Development
```
bun install
bun test
bun run typecheck
bun dev validate examples/sample-project   # run the CLI from source
bun link                                    # put orchestrator on your PATH (~/.bun/bin), running src/ directly
```

Dependencies, including the Bun version in `packageManager`, are kept current by [Renovate](https://docs.renovatebot.com/) (`renovate.json`): one grouped PR a week for minor and patch updates, a separate PR for each major, and a weekly lock file refresh. The eval fixture and the sample project are left alone.
