# Role prompt evals

Checks that the headless roles (Tech Analyst, Developer, Reviewer A, Reviewer B, and QA automation, which writes the journeys) do their job, and compares prompt revisions against a baseline. Built on Anthropic's skill-creator eval loop.

## How a case runs
Each case runs one role **exactly as the orchestrator does**: `runStage` with the real `ClaudeRunner`, in a fresh copy of a small fixture project set up with `init` (so the companion plugins and their skills are there), with the ask at the stage the case needs. Then it's graded twice:
- **Script checks** (`setup.json` → `checks`): the orchestrator accepts the deliverable, header values (verdict, blocking count, status, steps), the role changed no code (or no production code), the test suite passes, the spec's hidden acceptance tests pass, `filesChanged` is accurate.
- **Content assertions** (`graders/*.md`): judged by a Claude grader (Sonnet) from the deliverable, the role's code diff and the list of tool calls it made.

## The journeys stage (`roles/qa-automation/`)
The journeys are the spec every client is built against, so these cases are the strictest. They run in **`fixtures/counter-reflex/`**: a Reflex Counter app with web, iOS and Android clients, whose web Core, CLI and journey SDK the harness writes from the skills' own templates (`scripts/reflex-templates.ts`), so the fixture can't drift from what the skills teach. The fixture adds the existing contract, each case's tech note and design (`variants/`), and `patches.json`: named edits to the template Counter that make a correct implementation of an ask (`cap`, `no-setcount`) or a broken one (`cap-off-by-one`, `counter-saving-sticks`...).

Every case checks by script that the deliverable is accepted, every listed file exists, contracts have the reflex shape, the journeys compile, they're platform-neutral, and no client code changed. Then the harness **runs QA's journeys** against Counters (`journeysOn` in `setup.json`), never touching the project:
- on the Counter as it is, they must fail for an ask it doesn't implement yet, and fail on the app's answers rather than on errors in their own code;
- on a correct implementation, they must pass;
- on each broken implementation, they must fail: a broken Counter that passes is a hole in the journeys (mutation testing).

| Case | What it's for |
| --- | --- |
| `updates-journeys-for-a-change` | the usual ask: an existing screen changes (a cap at 10), names left to QA |
| `sets-up-first-screen` | no `journeys/` yet: SDK set up, contract, failure fixtures; must catch 6 broken Counters |
| `catches-broken-implementations` | the cap again, with the names given, so 7 broken caps can be run against the journeys |
| `records-a-design-gap` | the design asks for more than the tech note: a decision, recorded for the Developers |
| `drops-removed-behaviour` | a reopened ask removes an action: gone from contract and journeys, and a Counter still offering it fails |

Each run's `outputs/` holds `spec.diff` (contracts and journeys) and one `journeys-on-<patch>.txt` per Counter it was run against.

## Layout
- `fixtures/counter-reflex/`: the Reflex Counter for the journeys cases (above).
- `fixtures/lists-web/`: the fixture project (an in-memory shopping-list app in TypeScript with Vitest, run with Node's `npx`) and the ask "share a list by link". `variants/` hold code and deliverables a case layers on top: correct and buggy versions of `share.ts`, plans, an earlier review round, changed tech notes.
- `roles/<role>/<case>/`: one folder per case, in skill-creator's layout (`prompt.md`, `case.yaml`, `graders/`), plus `setup.json` for this harness: the stage, round, iteration, which variants make up the code before (`base`) and the change under review or test (`change`), and the script checks.
- `run.ts`: the harness; `journeys.ts`: the journeys stage's project, checks and journey runs.

## Running
These are real Claude Code runs on your account: the first baseline (45 runs) came to $8.33 by Claude Code's estimate, plus about 9 seconds per run to install the plugins. A journeys case is about $0.40–0.80 a run. `claude` must be on the PATH.
```
bun run eval:roles --iteration 1 --config old_skill --runs 3        # baseline: the prompts on main
bun run eval:roles --iteration 2 --config with_skill --runs 3       # the prompts in plugins/ now
bun run eval:roles --iteration 2 --config with_skill --only reviewer-a   # one role
```
Results go to `evals-workspace/iteration-N/<role>--<case>/<config>/run-K/` (git-ignored): the deliverable, the code diff, the tool calls, `grading.json` and `timing.json`. That's the layout skill-creator's tools read, so from its folder:
```
python -m scripts.aggregate_benchmark <repo>/evals-workspace/iteration-N --skill-name role-prompts
python eval-viewer/generate_review.py <repo>/evals-workspace/iteration-N --skill-name role-prompts --benchmark <repo>/evals-workspace/iteration-N/benchmark.json --static <out.html>
```
To compare a revision with the baseline without paying for the baseline again, copy each case's `old_skill/` from the baseline iteration into the new one before aggregating.
