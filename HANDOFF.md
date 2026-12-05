# Handoff: building agentic-workflow

Context for a fresh Claude Code session. Steps 1–5 were designed and built in a claude.ai chat. The first real runs and steps 6–7 were done in Claude Code on the Mac (1–2 December 2026). Read this, `CLAUDE.md` and `README.md`, then continue with the next steps.

Design doc (living): https://claude.ai/artifact/AwGcw7dqbJfCm5QJSWMXah

## What this is
A **toolkit** that runs a software team of Claude Code roles on any project (Android, iOS, web; more clients later as plugins). You give it an ask; an orchestrator CLI drives it through the roles and keeps a full history.

## Key decisions (and why)
- **Clean slate per role.** Every role runs in a fresh `claude` process and sees only the deliverables of earlier stages, never another role's reasoning. Independent roles catch what others miss. Subagents/skills sharing context were considered and rejected for this reason.
- **External orchestrator** (TypeScript CLI, `orchestrator`) starts each role as its own process. Interactive roles (Architect, Designer) open a normal `claude` session in the terminal; the rest run headless with `claude -p`. Running interactive roles as Claude desktop app sessions was considered and declined: keep the terminal.
- **Deliverables = Markdown + YAML header.** The orchestrator acts only on the header, validated with zod (`src/formats/deliverables.ts`). Templates use block lists of double-quoted items, because a real Developer once broke a one-line `[...]` list. Bad or missing deliverable → that client is blocked, logged, resumable.
- **Toolkit vs project.** Nothing project-specific in this repo. Each project has `.agentic/` (config, `overview.md`, role overrides) and `asks/ASK-N/` (deliverables, `ask.json` state, `events.jsonl` append-only history). `orchestrator init` sets it up and installs the plugins with `claude plugin install --scope project` (writing settings alone installs nothing, and headless roles never get the offer).
- **Headless permissions = per-client allowlist.** In `claude -p` with `acceptEdits`, any command needing approval is refused. Each client plugin lists its build/test commands in `plugins/<client>/permissions.json` (web: npm/npx/node; Android: `./gradlew`, `adb`; iOS: `xcodebuild`, `xcrun simctl`, `swift`); projects add more in `clients.<id>.allowedTools`. Passed as `--allowedTools`, recorded on `stage.started`. Chosen over `--permission-mode auto` for predictability.
- **Pro plan profile.** Opus only for the Architect, Sonnet elsewhere, Haiku only for utility. Reviewer B on the full track only, exploratory QA off, max 3 developer rounds (per iteration) before escalating. One client at a time; interactive stages for all clients first.
- **Tracks:** `full` (all stages), `change` (no design), `fix` (straight to the Developer).
- **Iterations** (`orchestrator iterate`): the Architect updates the tech note in place and sets `restartFrom` per client (design / analysis / implementation). A client never jumps ahead of where it is; one left out redoes everything after intake. Same files are updated in place; rounds keep counting across iterations (`firstRound` marks the iteration's first); reviewers see only the iteration's diff.
- **History.** Every run ends with an `ASK-N: history` commit so nothing is left dirty; `commit.created` is no longer written (git has the commits). Usage is logged for every stage: headless from `claude -p` JSON (cache tokens included, they're most of it), interactive from the session transcript's `cost-state` (`--session-id` fixes where it is).
- **Dashboard** (`orchestrator dashboard`): live read-only server on 127.0.0.1:4317, Node `http` only, no build step, page in `dashboard/index.html`, a small escaping Markdown renderer in `src/markdown.ts`. Mockups are served with a CSP sandbox header (an iframe `sandbox` attribute rendered blank in the in-app browser).
- **Built on Anthropic's skills.** `init` enables `design` + `engineering` (anthropics/knowledge-work-plugins) and `example-skills` (anthropics/skills). Role prompts name the skills to use.
- **Role prompts** are written and revised with Anthropic's skill-creator skill; interactive roles interview with the AskUserQuestion tool.

## Pipeline
intake (Architect, interactive) → design (Designer per client, interactive, `full` only) → journeys (QA automation, once per ask: contracts + journeys + fixtures) → analysis (Tech Analyst) → implementation (Developer, round N) → gate (the orchestrator runs this client's journeys) → review (Reviewer A, + B) → QA (exploratory via the CLI, optional) → parity (all clients' journeys) → done. Any failure goes back to the Developer. `iterate` reopens an ask at intake, then each client restarts where the Architect says.
Reviewers get the spec + a diff the orchestrator writes (`reviews/round-N.diff`, from `baseSha`), never the Developer's report. A failing round sends only the failing reports back to the Developer.

## Status
Merged to `main`: steps 1–6 (PRs #1–#8). **Open: PR #9, step 7 (dashboard)**, waiting for Joao's review. 86 tests passing on the branch.
- #5–#7: fixes from the first real run (usage with cache tokens, `init` installs plugins, per-client allowlist, sturdier headers, history fully committed, mockups as deliverables, interactive usage, allowed tools recorded).
- #8: step 6, `orchestrator iterate`.
- #9: step 7, `orchestrator dashboard`, and a full sample history in `examples/sample-project/` (two clients, two iterations, a sent-back round, a failed stage, a stage in progress, all deliverables).

**Real runs done** in `~/Documents/projects/agentic-playground` (web client, ASK-1, a tip calculator):
- Iteration 1: full track, all stages, one QA round sent back to the Developer, ~$3.41 headless (Claude Code's estimate).
- Iteration 2 ("replace 5% with 25%"): the Architect chose `change` track and `restartFrom: implementation`; round 3, one reviewer, QA, done; $1.39 including the Architect.
- `orchestrator dashboard -C ~/Documents/projects/agentic-playground` shows it all.

## Next steps
1. **Merge PR #9** after review.
2. **Test the role prompts with skill-creator's eval loop** on real sample asks (handoff step 4, never done). Includes the new Architect section on reopened asks.
3. **A real Android or iOS run.** Their allowlists (`plugins/android|ios/permissions.json`) are untested; the Developer needs an SDK on the machine (headless roles can't install one).
4. Dashboard: not checked in Firefox/Safari or at phone width.

## Known gaps
- Per-client git worktrees (parallel clients) are deferred; clients run one at a time.
- Android/iOS exploratory QA depends on an emulator/simulator + MCP tools (mobile-mcp, XcodeBuildMCP) being configured.
- Interactive usage relies on Claude Code's transcript format (`cost-state` lines), which isn't public; if it changes, those stages just log no usage.
- Folder trust: only the first interactive session asks (headless `claude -p` never does); `init` tells the user.

## Environment (Mac)
- The toolkit runs on **Bun** (Homebrew, `/opt/homebrew/bin/bun`) since step 9; Node is still installed (the eval fixture app uses npx/Vitest). Claude Code is at `~/.local/bin/claude`. JDK 21 and Gradle 9.9 are installed for Kotlin cores; Swift 6.4 comes with the Command Line Tools; no Xcode or Android Studio yet. Commands are run with `PATH="$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:$PATH"`.
- `orchestrator` is `bun link`ed (`~/.bun/bin/orchestrator` → `src/cli.ts`): it runs the source directly, so switching branches takes effect at once.
- `gh` is installed and logged in as jsilva05. The repo is public; `main` has a ruleset: changes only through PRs (0 approvals), no force pushes, no deletion. Outsiders can open PRs but can't merge them.

## How we work
- Joao is a mobile developer and wants to **learn by building**: one step at a time, explain the important choices, then he reviews. Ask design choices up front (AskUserQuestion with a recommended option) before building a step.
- **One PR per step**; he reviews and merges on GitHub. Branch names `step-N/<topic>`; fixes between steps used `first-real-run/<topic>`.
- **Show results in the app**: open deliverables in the file pane and pages in the browser pane, not Finder. The playground folder is added to the session for this.
- Run interactive stages in a Terminal panel tab for him; headless ones run on their own. When watching a run, use only line-buffered tools (no `cut`, `head`), and check the watcher fires before relying on it.
- Keep replies concise and direct.
