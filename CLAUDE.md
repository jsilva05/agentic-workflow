# agentic-workflow

This repo is a **toolkit**: generic building blocks reused by every project. It is never an app.

## Rules
- Nothing project-specific here: no app names, paths or business rules. Roles read project knowledge from the project's `.agentic/` folder.
- `src/formats/` is the contract between the orchestrator, the roles and the dashboard. Change it deliberately: update the zod schema, the sample in `examples/sample-project/` and the tests together.
- Deliverables are Markdown with a YAML header; the orchestrator acts only on the header, validated with a schema in `src/formats/deliverables.ts`.
- Roles only exchange deliverables (files under `asks/ASK-N/`), never reasoning or working notes. Every role starts from a clean slate.
- Role prompts (`plugins/*/roles/*.md`): write and revise them with Anthropic's skill-creator skill, and follow Claude Code's best practices (e.g. interactive roles interview the user with the AskUserQuestion tool).
- Every app the toolkit builds follows **Reflex** (Shopify's architecture: a UI-free Core, Elm-style ViewModels, a JSON introspection contract, a headless CLI, one journey suite for web, iOS and Android). No opt-out. The skills `core:reflex`, `web:reflex-web`, `ios:reflex-ios` and `android:reflex-android` teach it; role prompts tell roles to invoke them. Their code templates must build and agree: `bun scripts/check-reflex-templates.ts` after changing any of them.
- Any change under `plugins/<name>/` bumps that plugin's version in `.claude-plugin/plugin.json` (patch for fixes and wording): Claude Code caches plugins by version, so projects won't see it otherwise. CI checks it.
- Build on Anthropic's skills before writing our own. `init` enables their `design` and `engineering` plugins (anthropics/knowledge-work-plugins) and `example-skills` (anthropics/skills); role prompts name the skills to use. The list is `COMPANION_PLUGINS` in `src/toolkit.ts`.
- TypeScript on Bun, strict mode, ES modules. Bun runs the source directly: no build step, no `dist/`. `tsc --noEmit` is the typecheck. Validate anything read from disk with the zod schemas.

## Layout
- `src/cli.ts` — the `orchestrator` CLI; one file per command in `src/commands/` (logic in `<cmd>.ts`, prompts and printing in `<cmd>-cli.ts`)
- `src/toolkit.ts` — facts about the toolkit itself (version, marketplace, available clients), read from package files
- `src/formats/` — config, ask, event and deliverable-header schemas
- `src/store.ts` — the only code that reads/writes a project's `.agentic/` and `asks/`
- `src/pipeline/` — `stages.ts` (one definition per stage: role, inputs, deliverable, header schema) `engine.ts` (runs stages, blocks on bad deliverables, advances clients) `loops.ts` (review and QA rounds, back to the Developer, escalation) and `journeys.ts` (the journeys gate after each Developer round and the parity run across clients, both run by the orchestrator itself)
- `src/runner/` — runs one role in a fresh process: `claude.ts` (real), `stub.ts` (fake deliverables, for tests and trying the flow)
- `src/roles.ts` — builds a role's instructions (toolkit layers + project overrides) and picks its model
- Dashboard: `src/commands/dashboard.ts` (views built from an ask's files), `dashboard-server.ts` (read-only HTTP on 127.0.0.1), `dashboard/index.html` (the page, plain HTML/JS, no build); `src/markdown.ts` renders deliverables, escaping everything
- `plugins/<plugin>/roles/<role>.md` — role instructions; `plugins/core/templates/` — deliverable templates; `plugins/<plugin>/skills/` — the Reflex skills (`references/` hold the protocol and per-platform code templates)
- `scripts/check-plugin-versions.ts` — fails when a plugin changed without a version bump (Claude Code caches plugins by version); CI runs it on pull requests, `bun run check:plugins` locally
- `scripts/check-reflex-templates.ts` — builds the Reflex templates on web, iOS and Android and checks their CLIs answer identically (macOS; needs Swift, a JDK and Gradle)
- `.claude-plugin/marketplace.json` + `plugins/<name>/` — role plugins (`core`, one per client)
- `examples/sample-project/` — a fake project used by tests and dashboard development
- `evals/` — role prompt evals (skill-creator's loop): cases in `evals/roles/<role>/<case>/`, a Reflex Counter fixture (`evals/fixtures/counter-reflex/`, built from the Reflex templates, with patches for correct and broken changes), and `run.ts`, which runs each role through the real `runStage`. Results in `evals-workspace/` (git-ignored). run with `bun run eval:roles`; flags in `evals/README.md`
- `test/` — `bun test` (`bunfig.toml` keeps it to `test/`)

## Commands
- `bun test` · `bun run typecheck` · `bun dev <command>`
