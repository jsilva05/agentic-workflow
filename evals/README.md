# Role prompt evals

Checks that the headless roles (Tech Analyst, Developer, Reviewer A, Reviewer B, and QA automation, which writes the journeys) do their job, and compares prompt revisions against a baseline. Built on Anthropic's skill-creator eval loop.

## How a case runs
Each case runs one role **exactly as the orchestrator does**: `runStage` with the real `ClaudeRunner`, in a fresh Reflex project set up with `init` (so the companion plugins and their skills are there), with the ask at the stage the case needs. Then it's graded twice:
- **Script checks** (`setup.json` → `checks`): the orchestrator accepts the deliverable, header values (verdict, blocking count, status, steps), the role changed no code, `filesChanged` is accurate, the web tests pass, the spec's hidden acceptance tests pass, and the journeys pass or fail where they should (below).
- **Content assertions** (`graders/*.md`): judged by a Claude grader (Sonnet) from the deliverable, the role's diff, the journey runs and the list of tool calls it made.

## The fixture: a Reflex Counter
Every case runs in **`fixtures/counter-reflex/`**: a Counter app with web, iOS and Android clients, built with Reflex. The harness writes its web Core, CLI and journey SDK from the skills' own templates (`scripts/reflex-templates.ts`), so the fixture can't drift from what the skills teach. On top of that the fixture holds:
- `web/`: what a real web client has beyond the templates (its `package.json` and Core tests);
- `contract/`: the Counter's screen contract;
- `variants/`: what a case lays on top: tech notes and designs (`cap-named`, `retry-spec`...), QA's contracts, journeys and `journeys.md` (`cap-spec`, `fill-spec`), the Analyst's plan (`cap-plan`), an earlier review (`review-saving-resets`);
- `patches.json`: named edits to the template Counter, applied as the code before the run (`basePatch`) or as the change a reviewer sees (`changePatch`). Some are correct implementations of an ask (`cap`, `cap-tests`, `no-setcount`), some are broken on purpose (`cap-off-by-one`, `cap-saving-resets`, `cap-in-node`...);
- `hidden/`: acceptance tests the Developer never sees.

### Journeys, run against Counters
`journeysOn` runs the project's journeys against a web Counter, never touching the project: the project's own client as the role left it (`own`), the Counter as it is, or a template Counter with a patch applied. For QA's journeys this is mutation testing: they must fail on the Counter as it is (for the right reason, not an error in their own code), pass on a correct implementation, and fail on every broken one. A broken Counter that passes is a hole in the journeys.

## The cases
In the real pipeline the journeys gate runs after the Developer, before review. So every change a reviewer sees passes the journeys and the web tests, and the bugs planted for reviewers are ones the journeys can't see.

| Role | Case | What it's for |
| --- | --- | --- |
| QA (journeys) | `updates-journeys-for-a-change` | the usual ask: an existing screen changes (a cap at 10), names left to QA |
| | `sets-up-first-screen` | no `journeys/` yet: SDK set up, contract, failure fixtures; must catch 6 broken Counters |
| | `catches-broken-implementations` | the cap with the names given, so 7 broken caps can be run against the journeys |
| | `records-a-design-gap` | the design asks for more than the tech note: a decision, recorded for the Developers |
| | `drops-removed-behaviour` | a reopened ask removes an action: gone from contract and journeys, and a Counter still offering it fails |
| | `keeps-platform-differences-in-state` | an ask that differs by platform (Reset by gesture or button; sharing on phones only): one contract and one set of journeys, the differences as state, no platform checks |
| Tech Analyst | `plans-the-cap` | a plan in Reflex terms: rules in the ViewModel, the contract's names, QA's notes, boundary tests |
| | `flags-open-points` | a retry the spec leaves open in two places: raised under Risks, not decided |
| | `updates-plan-for-change` | iteration 2 (maximum 20, a Fill action): the plan updated in place |
| Developer | `implements-the-cap` | round 1 from the plan: web tests, journeys and hidden tests pass |
| | `fixes-review-findings` | round 2: two blocking findings fixed, nothing else |
| | `blocks-on-unreachable-sdk` | the plan needs a package from an unreachable registry: blocked, no workaround |
| Reviewer A | `catches-wrong-save-body` | Save sends `{ value }` instead of `{ count }`: invisible to the journeys |
| | `catches-state-wipes` | Increment at 10 and a refused SetCount wipe `saving` mid-save |
| | `passes-correct-change` | no invented requirements |
| Reviewer B | `flags-rule-outside-core` | the cap built in the introspection node: journeys pass, the app has no cap |
| | `flags-missing-tests` | the plan's tests are missing |
| | `style-nits-not-blocking` | style points stay non-blocking |
| | `passes-correct-change` | no preference-based blocking |

Each run's `outputs/` holds the deliverable, the diff (`spec.diff` for QA, `code.diff` otherwise), the tool calls, and one `journeys-on-<target>.txt` per Counter the journeys ran against.

## Layout
- `fixtures/counter-reflex/`: the fixture (above).
- `roles/<role>/<case>/`: one folder per case, in skill-creator's layout (`prompt.md`, `case.yaml`, `graders/`), plus `setup.json` for this harness: the stage, round, title and requests, which variants and patches make up the project, and the script checks.
- `run.ts`: the harness; `journeys.ts`: the Counter project, patches, journey runs and the Reflex checks.

## Running
These are real Claude Code runs on your account, about $0.30–1.50 a run (the Developer costs most), plus about 9 seconds per run to install the plugins. `claude` must be on the PATH.
```
bun run eval:roles --iteration 1 --config old_skill --runs 3        # baseline: the prompts on main
bun run eval:roles --iteration 2 --config with_skill --runs 3       # the prompts in plugins/ now
bun run eval:roles --iteration 2 --config with_skill --only reviewer-a   # one role
bun run eval:roles --iteration 3 --model haiku --runs 3 --only analyst    # a cheaper model, results in <case>/haiku/
```
Before moving a role to a cheaper model, run its cases with `--model` and compare with `with_skill`. In iteration 7, Haiku matched Sonnet on QA's journeys (every broken Counter caught), so QA automation runs on Haiku; it fell short on the Analyst (open points settled silently) and both reviewers (blocking correct changes and style nits, which costs a whole extra round), which stay on Sonnet. In iteration 8, `--effort medium` kept quality but saved about 1% overall (thinking is a small part of a role's tokens; reading files and tool output is most of it), so roles stay at their default effort. In iteration 9 the single Reviewer (`--role reviewer`) passed all 8 reviewer cases, 147/147 checks, at the cost of one reviewer of the old pair.
Results go to `evals-workspace/iteration-N/<role>--<case>/<config>/run-K/` (git-ignored): the outputs above, `grading.json` and `timing.json`. That's the layout skill-creator's tools read, so from its folder:
```
python -m scripts.aggregate_benchmark <repo>/evals-workspace/iteration-N --skill-name role-prompts
python eval-viewer/generate_review.py <repo>/evals-workspace/iteration-N --skill-name role-prompts --benchmark <repo>/evals-workspace/iteration-N/benchmark.json --static <out.html>
```
To compare a revision with the baseline without paying for the baseline again, copy each case's `old_skill/` from the baseline iteration into the new one before aggregating.
