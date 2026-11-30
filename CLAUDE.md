# agentic-workflow

This repo is a **toolkit**: generic building blocks reused by every project. It is never an app.

## Rules
- Nothing project-specific here: no app names, paths or business rules. Roles read project knowledge from the project's `.agentic/` folder.
- `src/formats/` is the contract between the orchestrator, the roles and the dashboard. Change it deliberately: update the zod schema, the sample in `examples/sample-project/` and the tests together.
- Roles only exchange deliverables (files under `asks/ASK-N/`), never reasoning or working notes. Every role starts from a clean slate.
- TypeScript, strict mode, ES modules. Validate anything read from disk with the zod schemas.

## Layout
- `src/cli.ts` — the `orchestrator` CLI; one file per command in `src/commands/` (logic in `<cmd>.ts`, prompts and printing in `<cmd>-cli.ts`)
- `src/toolkit.ts` — facts about the toolkit itself (version, marketplace, available clients), read from package files
- `src/formats/` — config, ask and event schemas
- `.claude-plugin/marketplace.json` + `plugins/<name>/` — role plugins (`core`, one per client)
- `examples/sample-project/` — a fake project used by tests and dashboard development
- `test/` — vitest

## Commands
- `npm test` · `npm run typecheck` · `npm run dev -- <command>`
