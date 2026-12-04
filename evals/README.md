# Role prompt evals

Checks that the headless roles (Tech Analyst, Developer, Reviewer A, Reviewer B, QA automation) do their job, and compares prompt revisions against a baseline. Built on Anthropic's skill-creator eval loop.

## How a case runs
Each case runs one role **exactly as the orchestrator does**: `runStage` with the real `ClaudeRunner`, in a fresh copy of a small fixture project set up with `init` (so the companion plugins and their skills are there), with the ask at the stage the case needs. Then it's graded twice:
- **Script checks** (`setup.json` → `checks`): the orchestrator accepts the deliverable, header values (verdict, blocking count, status, steps), the role changed no code (or no production code), the test suite passes, the spec's hidden acceptance tests pass, `filesChanged` is accurate.
- **Content assertions** (`graders/*.md`): judged by a Claude grader (Sonnet) from the deliverable, the role's code diff and the list of tool calls it made.

## Layout
- `fixtures/lists-web/`: the fixture project (an in-memory shopping-list app in TypeScript with Vitest, run with Node's `npx`) and the ask "share a list by link". `variants/` hold code and deliverables a case layers on top: correct and buggy versions of `share.ts`, plans, an earlier review round, changed tech notes.
- `roles/<role>/<case>/`: one folder per case, in skill-creator's layout (`prompt.md`, `case.yaml`, `graders/`), plus `setup.json` for this harness: the stage, round, iteration, which variants make up the code before (`base`) and the change under review or test (`change`), and the script checks.
- `run.ts`: the harness.

## Running
These are real Claude Code runs on your account: the first baseline (45 runs) came to $8.33 by Claude Code's estimate, plus about 9 seconds per run to install the plugins.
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
