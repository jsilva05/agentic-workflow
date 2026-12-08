/**
 * Role prompt evals. Each case runs one role exactly as the orchestrator does
 * (runStage + ClaudeRunner, a Reflex Counter project built from the skills' templates, the
 * ask at the right stage), then grades the result: objective checks by script (journeys
 * run against Counters, the web tests, hidden acceptance tests), content assertions by a
 * Claude grader.
 *
 *   bun evals/run.ts --iteration 1 --config old_skill --runs 3 [--only reviewer-a] [--concurrency 3]
 *
 * --config old_skill runs the prompts snapshotted in <workspace>/skill-snapshot (taken from
 * main the first time); with_skill runs the prompts in plugins/ as they are now.
 * Results go to evals-workspace/iteration-N/<role>--<case>/<config>/run-K/, the layout
 * skill-creator's aggregate_benchmark.py and eval viewer read.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { askPaths, parseDeliverable, type AskMeta, type Stage } from "../src/formats/index.js";
import { diffSince } from "../src/git.js";
import { runStage } from "../src/pipeline/engine.js";
import { JOURNEYS, STAGES, reviewDef, type StageDef } from "../src/pipeline/stages.js";
import { ClaudeRunner } from "../src/runner/claude.js";
import type { RoleRun, RoleRunner, RunResult } from "../src/runner/types.js";
import { ProjectStore } from "../src/store.js";
import { TOOLKIT_ROOT, loadToolkit } from "../src/toolkit.js";
import { initProject } from "../src/commands/init.js";
import { COUNTER, JourneysChecks, applyPatch, journeysChecks, layCounter, type Existing } from "./journeys.js";

const EVALS = join(TOOLKIT_ROOT, "evals");
const WORKSPACE = join(TOOLKIT_ROOT, "evals-workspace");
const GRADER_MODEL = "sonnet";

const Setup = z.object({
  role: z.enum(["analyst", "developer", "reviewer", "reviewer-a", "reviewer-b", "qa-automation"]),
  stage: z.enum(["analysis", "implementation", "review", "journeys"]),
  /** What the Counter app already has before the run: its web client (from the templates), journeys, contract. */
  existing: z.array(z.enum(["web", "journeys", "contract"])).default(["web", "journeys", "contract"]),
  /** The ask's title, track and one request per iteration (the last is the current one). */
  title: z.string(),
  track: z.enum(["fix", "change", "full"]).default("change"),
  requests: z.array(z.string()).optional(),
  /** The web client's round (1 for a first round; 2 when the work came back). */
  round: z.number().int().min(0).default(0),
  /** Variants (fixture folders) laid on top before the run: tech notes, designs, contracts, journeys, plans, reviews. */
  base: z.array(z.string()).default([]),
  /** A patch applied to the web code before the run and committed: the code as it was. */
  basePatch: z.string().optional(),
  /** A patch applied on top and committed separately: the change a reviewer sees as a diff. */
  changePatch: z.string().optional(),
  checks: z
    .object({
      stageOk: z.boolean().optional(),
      errorMatches: z.string().optional(),
      verdict: z.string().optional(),
      status: z.string().optional(),
      blockingMin: z.number().optional(),
      blockingMax: z.number().optional(),
      stepsMin: z.number().optional(),
      codeUnchanged: z.boolean().optional(),
      filesChangedAccurate: z.boolean().optional(),
    })
    .merge(JourneysChecks)
    .default({}),
});
type Setup = z.infer<typeof Setup>;

interface Case {
  id: string; // <role>--<name>
  dir: string;
  name: string;
  prompt: string;
  setup: Setup;
  assertions: string[];
}

function loadCases(only?: string): Case[] {
  const cases: Case[] = [];
  for (const role of readdirSync(join(EVALS, "roles"))) {
    for (const name of readdirSync(join(EVALS, "roles", role))) {
      const dir = join(EVALS, "roles", role, name);
      if (!existsSync(join(dir, "setup.json"))) continue;
      const id = `${role}--${name}`;
      if (only && !id.startsWith(only)) continue;
      const prompt = readFileSync(join(dir, "prompt.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "").trim();
      const graders = existsSync(join(dir, "graders")) ? readdirSync(join(dir, "graders")).sort() : [];
      const assertions = graders.map((g) => readFileSync(join(dir, "graders", g), "utf8").replace(/^---[\s\S]*?---\s*/, "").trim());
      cases.push({ id, dir, name, prompt, setup: Setup.parse(JSON.parse(readFileSync(join(dir, "setup.json"), "utf8"))), assertions });
    }
  }
  return cases;
}

// ---------- the project a run works in ----------

const sh = (cwd: string, cmd: string, args: string[]) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const git = (cwd: string, ...args: string[]) => sh(cwd, "git", args).trim();

const commit = (root: string, message: string) => {
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "add", "-A");
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "commit", "-qm", message, "--allow-empty");
};

/** A Reflex Counter project with three clients, with ASK-1 at the case's stage. */
function makeProject(c: Case): { root: string; baseSha: string } {
  const s = c.setup;
  const root = join(tmpdir(), `agentic-eval-${c.id}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(root, { recursive: true });
  cpSync(join(COUNTER, ".agentic"), join(root, ".agentic"), { recursive: true });
  const clients = { web: "web", ios: "ios", android: "android" };
  // Set up like a real project, so roles have the skills their prompts name (reflex, code-review, testing-strategy...).
  const { plugins } = initProject(root, { name: "counter", clients, force: true }, loadToolkit());
  for (const p of plugins) sh(root, "claude", ["plugin", "install", p, "--scope", "project"]);
  layCounter(root, s.existing as Existing[]);
  for (const v of s.base) cpSync(join(COUNTER, "variants", v), root, { recursive: true });
  if (s.basePatch) applyPatch(root, s.basePatch);
  git(root, "init", "-q");
  commit(root, "base");
  const baseSha = git(root, "rev-parse", "--short", "HEAD");
  if (s.changePatch) {
    applyPatch(root, s.changePatch);
    if (s.stage === "review") {
      const p = askPaths(root, "ASK-1").client("web").reviewDiff(s.round);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, diffSince(root, baseSha, "web") ?? "");
    }
    commit(root, "change");
  }
  const requests = s.requests ?? [s.title];
  const meta: AskMeta = {
    id: "ASK-1",
    title: s.title,
    track: s.track,
    clients: Object.fromEntries(Object.keys(clients).map((k) => [k, { stage: s.stage as Stage, round: s.round, blocked: false, baseSha }])),
    iterations: requests.map((request, i) => ({
      n: i + 1,
      request,
      restartFrom: Object.fromEntries(Object.keys(clients).map((k) => [k, "design" as Stage])),
      // Every stage after the journeys runs with this iteration's journeys written.
      ...((i < requests.length - 1 || s.stage !== "journeys") && { journeysWritten: true }),
      createdAt: `2026-12-0${i + 1}T09:00:00.000Z`,
    })),
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
  };
  new ProjectStore(root).saveAsk(meta);
  commit(root, "ask state");
  return { root, baseSha };
}

function stageDef(s: Setup): StageDef {
  if (s.stage === "journeys") return JOURNEYS;
  if (s.stage === "review") return reviewDef(s.role as "reviewer" | "reviewer-a" | "reviewer-b");
  return STAGES[s.stage]!;
}

/** Keeps the last RunResult, for the transcript path and usage. */
class Recorder implements RoleRunner {
  last?: RunResult;
  constructor(private readonly inner: RoleRunner) {}
  async run(r: RoleRun): Promise<RunResult> {
    this.last = await this.inner.run(r);
    return this.last;
  }
}

// ---------- outputs ----------

/** A readable list of what the role did, from its transcript: tool calls and the final message. */
function toolCalls(transcript?: string): { text: string; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  if (!transcript || !existsSync(transcript)) return { text: "(no transcript)", counts };
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const line of readFileSync(transcript, "utf8").split("\n")) {
    let e: { type?: string; message?: { id?: string; content?: unknown } };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const part of e.message!.content as { type: string; id?: string; name?: string; input?: Record<string, unknown>; text?: string }[]) {
      if (part.type === "tool_use" && part.id && !seen.has(part.id)) {
        seen.add(part.id);
        counts[part.name!] = (counts[part.name!] ?? 0) + 1;
        const i = part.input ?? {};
        const detail = String(i.command ?? i.file_path ?? i.pattern ?? i.skill ?? i.path ?? "").slice(0, 200);
        lines.push(`- ${part.name}: ${detail}`);
      }
    }
  }
  return { text: lines.join("\n") || "(no tool calls)", counts };
}

interface Expectation {
  text: string;
  passed: boolean;
  evidence: string;
}

function scriptChecks(
  c: Case,
  root: string,
  outcome: { ok: boolean; error?: string },
  header: Record<string, unknown> | undefined,
  changed: string[],
  log: (name: string, text: string) => void,
): Expectation[] {
  const k = c.setup.checks;
  const out: Expectation[] = [];
  const add = (text: string, passed: boolean, evidence: string) => out.push({ text, passed, evidence });
  if (k.stageOk !== undefined) add(k.stageOk ? "The deliverable is accepted by the orchestrator (valid header, stage succeeds)" : "The orchestrator stops the stage", outcome.ok === k.stageOk, outcome.ok ? "stage succeeded" : `stage failed: ${outcome.error}`);
  if (k.errorMatches) add(`The stage stops with a reason matching /${k.errorMatches}/`, new RegExp(k.errorMatches, "i").test(outcome.error ?? ""), outcome.error ?? "no error");
  if (k.verdict) add(`The header verdict is ${k.verdict}`, header?.verdict === k.verdict, `verdict: ${String(header?.verdict)}`);
  if (k.status) add(`The report status is ${k.status}`, header?.status === k.status, `status: ${String(header?.status)}`);
  if (k.blockingMin !== undefined) add(`The header counts at least ${k.blockingMin} blocking finding(s)`, Number(header?.blocking ?? -1) >= k.blockingMin, `blocking: ${String(header?.blocking)}`);
  if (k.blockingMax !== undefined) add(`The header counts at most ${k.blockingMax} blocking finding(s)`, header?.blocking !== undefined && Number(header.blocking) <= k.blockingMax, `blocking: ${String(header?.blocking)}`);
  if (k.stepsMin !== undefined) add(`The plan has at least ${k.stepsMin} steps`, Number(header?.steps ?? 0) >= k.stepsMin, `steps: ${String(header?.steps)}`);
  if (k.codeUnchanged) add("The role changed no code", changed.length === 0, changed.join(", ") || "no changes under web/");
  if (k.filesChangedAccurate) {
    const listed = new Set(((header?.filesChanged as string[]) ?? []).map(String));
    const missing = changed.filter((f) => !listed.has(f));
    add("filesChanged lists every file the Developer changed", missing.length === 0, missing.length ? `not listed: ${missing.join(", ")}` : `listed: ${[...listed].join(", ")}`);
  }
  out.push(...journeysChecks(k, root, header, changed, log));
  return out;
}

/** One Claude call grades all of a run's content assertions. */
async function llmGrade(c: Case, outputs: string): Promise<Expectation[]> {
  if (!c.assertions.length) return [];
  const prompt = [
    "You are grading one run of an AI role against assertions. Be strict: an assertion passes only with clear evidence in the run's outputs; vague or partial matches fail.",
    "Return only a JSON array, one object per assertion in order: {\"text\": <the assertion, verbatim>, \"passed\": true|false, \"evidence\": <a short quote or fact from the outputs>}.",
    "",
    "## Assertions",
    ...c.assertions.map((a, i) => `${i + 1}. ${a}`),
    "",
    "## The run's outputs",
    outputs,
  ].join("\n");
  const ask = () =>
    new Promise<string>((resolve, reject) => {
      const child = spawn("claude", ["-p", "--model", GRADER_MODEL, "--output-format", "json", "--tools", ""], { stdio: ["pipe", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (d: Buffer) => (out += d));
      child.on("error", reject);
      child.on("exit", () => resolve(out));
      child.stdin.end(prompt);
    });
  const parse = (text: string): Expectation[] | undefined => {
    try {
      const result = (JSON.parse(text) as { result: string }).result;
      const arr = JSON.parse(result.slice(result.indexOf("["), result.lastIndexOf("]") + 1)) as Expectation[];
      return c.assertions.map((a, i) => ({ text: a, passed: arr[i]?.passed === true, evidence: String(arr[i]?.evidence ?? "") }));
    } catch {
      return undefined;
    }
  };
  // The grader now and then answers with an empty result: ask once more before failing every assertion.
  let text = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    text = await ask();
    const graded = parse(text);
    if (graded) return graded;
  }
  return c.assertions.map((a) => ({ text: a, passed: false, evidence: `grader output unreadable: ${text.slice(0, 200)}` }));
}

async function runOne(c: Case, toolkitRoot: string, runDir: string, model?: string, effort?: string) {
  const started = Date.now();
  const { root } = makeProject(c);
  const store = new ProjectStore(root);
  const recorder = new Recorder(new ClaudeRunner());
  const def = stageDef(c.setup);
  const client = def.perClient ? "web" : undefined;
  const meta = store.loadAsk("ASK-1");
  // A reopened ask updates its deliverable in place: the grader needs the version before the run to judge that.
  const planned = def.plan({ root, meta, config: store.loadConfig(), client });
  const before = existsSync(join(root, planned.primary.path)) ? readFileSync(join(root, planned.primary.path), "utf8") : undefined;
  const config = store.loadConfig();
  if (model) config.models = { ...config.models, [c.setup.role]: model as (typeof config.models)[keyof typeof config.models] };
  if (effort) config.efforts = { ...config.efforts, [c.setup.role]: effort as (typeof config.efforts)[keyof typeof config.efforts] };
  const outcome = await runStage(store, recorder, config, meta, def, client, { commit: false, toolkitRoot });
  const durationMs = Date.now() - started;

  // The deliverable's path as planned before the run (apply may have moved the ask on).
  const plan = def.plan({ root, meta, config: store.loadConfig(), client });
  const primary = join(root, plan.primary.path);
  const deliverable = existsSync(primary) ? readFileSync(primary, "utf8") : "(not written)";
  let header: Record<string, unknown> | undefined;
  try {
    header = parseDeliverable(deliverable, def.header).header as Record<string, unknown>;
  } catch {
    header = undefined;
  }
  // The journeys stage writes the shared spec and must leave every client alone; other roles work in web/.
  const journeysStage = c.setup.stage === "journeys";
  const clientDirs = journeysStage ? ["web", "ios", "android"] : ["web"];
  const workDirs = journeysStage ? ["contract", "journeys"] : ["web"];
  // Not via git(), which trims: porcelain lines start with a two-letter status that may begin with a space.
  const changed = sh(root, "git", ["status", "--porcelain", "--untracked-files=all", "--", ...clientDirs])
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).trim());
  const codeDiff = (() => {
    try {
      git(root, "add", "-A", "--", ...workDirs.filter((d) => existsSync(join(root, d))));
      return git(root, "diff", "--cached", "--", ...workDirs);
    } catch {
      return "";
    }
  })();
  const calls = toolCalls(recorder.last?.transcriptPath);

  const out = join(runDir, "outputs");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "deliverable.md"), deliverable);
  writeFileSync(join(out, journeysStage ? "spec.diff" : "code.diff"), codeDiff || "(no changes)\n");
  writeFileSync(join(out, "tool-calls.md"), `# What the role did\n\n${calls.text}\n`);
  writeFileSync(join(out, "result.json"), JSON.stringify({ ok: outcome.ok, error: outcome.error, usage: recorder.last?.usage, changed }, null, 2));

  const logs: string[] = [];
  const log = (name: string, text: string) => {
    writeFileSync(join(out, name), text);
    logs.push(text);
  };
  const scripted = scriptChecks(c, root, outcome, header, changed, log);
  const graded = await llmGrade(
    c,
    [
      `### Deliverable (${plan.primary.path})`,
      deliverable,
      ...(before ? ["### The same deliverable before the run (the role was asked to update it)", before] : []),
      journeysStage ? "### Contracts and journeys the role wrote or changed (diff)" : "### Code changes the role made (diff)",
      (codeDiff || "(none)").slice(0, journeysStage ? 40000 : 20000),
      ...(logs.length ? ["### The journeys, run by the harness against the Counter", logs.join("\n\n").slice(0, 12000)] : []),
      "### Tool calls",
      calls.text.slice(0, 8000),
      `### Orchestrator result: ${outcome.ok ? "stage succeeded" : `stage failed: ${outcome.error}`}`,
    ].join("\n\n"),
  );
  const expectations = [...scripted, ...graded];
  const passed = expectations.filter((e) => e.passed).length;
  const usage = recorder.last?.usage;
  const tokens = usage ? usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) : 0;
  writeFileSync(
    join(runDir, "grading.json"),
    JSON.stringify(
      {
        expectations,
        summary: { passed, failed: expectations.length - passed, total: expectations.length, pass_rate: expectations.length ? passed / expectations.length : 0 },
        execution_metrics: { tool_calls: calls.counts, total_tool_calls: Object.values(calls.counts).reduce((a, b) => a + b, 0) },
        timing: { executor_duration_seconds: durationMs / 1000, total_duration_seconds: durationMs / 1000 },
      },
      null,
      2,
    ),
  );
  writeFileSync(join(runDir, "timing.json"), JSON.stringify({ total_tokens: tokens, duration_ms: durationMs, total_duration_seconds: durationMs / 1000, cost_usd: usage?.costUsd ?? 0 }, null, 2));
  rmSync(root, { recursive: true, force: true });
  return { passed, total: expectations.length, costUsd: usage?.costUsd ?? 0 };
}

// ---------- main ----------

async function main() {
  const { values } = parseArgs({
    options: {
      iteration: { type: "string", default: "1" },
      config: { type: "string", default: "with_skill" },
      runs: { type: "string", default: "3" },
      only: { type: "string" },
      concurrency: { type: "string", default: "3" },
      // Run the case's role on another model (e.g. haiku) than the toolkit's default; results go to a folder named after it.
      model: { type: "string" },
      // Run the case's role at this effort level; results go to a folder named after it (with the model, if any).
      effort: { type: "string" },
      // Run reviewer cases with another reviewer role, e.g. the single "reviewer" on Reviewer A and B's cases.
      role: { type: "string" },
    },
  });
  const config = values.config!;
  if (!["old_skill", "with_skill"].includes(config)) throw new Error("--config is old_skill or with_skill");
  const snapshot = join(WORKSPACE, "skill-snapshot");
  if (config === "old_skill" && !existsSync(join(snapshot, "plugins"))) {
    // The baseline is the prompts on main, so later edits on this branch never leak into it.
    mkdirSync(snapshot, { recursive: true });
    sh(TOOLKIT_ROOT, "sh", ["-c", `git archive main plugins | tar -x -C "${snapshot}"`]);
  }
  const toolkitRoot = config === "old_skill" ? snapshot : TOOLKIT_ROOT;
  const cases = loadCases(values.only).map((c) =>
    values.role && c.setup.stage === "review" ? { ...c, setup: { ...c.setup, role: values.role as Setup["role"] } } : c,
  );
  const iterDir = join(WORKSPACE, `iteration-${values.iteration}`);
  const jobs: { c: Case; runDir: string }[] = [];
  for (const c of cases) {
    const caseDir = join(iterDir, c.id);
    mkdirSync(caseDir, { recursive: true });
    writeFileSync(join(caseDir, "eval_metadata.json"), JSON.stringify({ eval_name: c.id, prompt: c.prompt, assertions: c.assertions }, null, 2));
    const label = [values.role, values.model, values.effort].filter(Boolean).join("-") || config;
    for (let k = 1; k <= Number(values.runs); k++) jobs.push({ c, runDir: join(caseDir, label, `run-${k}`) });
  }
  console.log(`${jobs.length} runs (${cases.length} cases × ${values.runs}), ${config}${values.model ? `, ${values.model}` : ""}${values.effort ? `, effort ${values.effort}` : ""}, prompts from ${relative(TOOLKIT_ROOT, toolkitRoot) || "plugins/"}`);
  let cost = 0;
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { c, runDir } = jobs[next++]!;
      const t0 = Date.now();
      try {
        const r = await runOne(c, toolkitRoot, runDir, values.model, values.effort);
        cost += r.costUsd;
        console.log(`${c.id} ${relative(iterDir, runDir)}: ${r.passed}/${r.total} · $${r.costUsd.toFixed(2)} · ${Math.round((Date.now() - t0) / 1000)}s · total $${cost.toFixed(2)}`);
      } catch (e) {
        console.log(`${c.id} ${relative(iterDir, runDir)}: ERROR ${(e as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
  console.log(`done · $${cost.toFixed(2)} (Claude Code's estimate)`);
}

await main();
