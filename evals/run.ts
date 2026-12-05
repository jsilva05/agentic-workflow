/**
 * Role prompt evals. Each case runs one role exactly as the orchestrator does
 * (runStage + ClaudeRunner, a fixture project, the ask at the right stage), then grades
 * the result: objective checks by script, content assertions by a Claude grader.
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
import { JOURNEYS, STAGES, qaDef, reviewDef, type StageDef } from "../src/pipeline/stages.js";
import { ClaudeRunner } from "../src/runner/claude.js";
import type { RoleRun, RoleRunner, RunResult } from "../src/runner/types.js";
import { ProjectStore } from "../src/store.js";
import { TOOLKIT_ROOT, loadToolkit } from "../src/toolkit.js";
import { initProject } from "../src/commands/init.js";
import { COUNTER, JourneysChecks, journeysChecks, layCounter, type Existing } from "./journeys.js";

const EVALS = join(TOOLKIT_ROOT, "evals");
const FIXTURE = join(EVALS, "fixtures", "lists-web");
const WORKSPACE = join(TOOLKIT_ROOT, "evals-workspace");
const GRADER_MODEL = "sonnet";

const Setup = z.object({
  role: z.enum(["analyst", "developer", "reviewer-a", "reviewer-b", "qa-automation"]),
  stage: z.enum(["analysis", "implementation", "review", "qa", "journeys"]),
  /** lists-web: the plain TypeScript app (analyst, developer, reviewers). counter-reflex: the Reflex Counter (journeys). */
  fixture: z.enum(["lists-web", "counter-reflex"]).default("lists-web"),
  /** counter-reflex: what the app already has before the run. */
  existing: z.array(z.enum(["web", "journeys", "contract"])).default([]),
  /** counter-reflex: the ask's title, track and one request per iteration (the last is the current one). */
  title: z.string().optional(),
  track: z.enum(["fix", "change", "full"]).optional(),
  requests: z.array(z.string()).optional(),
  iteration: z.number().int().min(1).default(1),
  round: z.number().int().min(0).default(0),
  /** Variants committed before the run: the code as it was. */
  base: z.array(z.string()).default([]),
  /** Variants committed on top: the change under review or test (reviewers see its diff). */
  change: z.array(z.string()).default([]),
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
      productionCodeUnchanged: z.boolean().optional(),
      testsPass: z.boolean().optional(),
      hiddenTestsPass: z.boolean().optional(),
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

function overlay(root: string, variants: string[], fixture = FIXTURE) {
  for (const v of variants) cpSync(join(fixture, "variants", v), root, { recursive: true });
}

const commit = (root: string, message: string) => {
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "add", "-A");
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "commit", "-qm", message, "--allow-empty");
};

/** A Reflex Counter project with three clients, at the journeys stage of ASK-1. */
function makeCounterProject(c: Case): { root: string; baseSha: string } {
  const s = c.setup;
  const root = join(tmpdir(), `agentic-eval-${c.id}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(root, { recursive: true });
  cpSync(join(COUNTER, ".agentic"), join(root, ".agentic"), { recursive: true });
  const clients = { web: "web", ios: "ios", android: "android" };
  const { plugins } = initProject(root, { name: "counter", clients, force: true }, loadToolkit());
  for (const p of plugins) sh(root, "claude", ["plugin", "install", p, "--scope", "project"]);
  layCounter(root, s.existing as Existing[]);
  overlay(root, s.base, COUNTER);
  git(root, "init", "-q");
  commit(root, "base");
  const baseSha = git(root, "rev-parse", "--short", "HEAD");
  const requests = s.requests ?? [s.title ?? "Counter"];
  const meta: AskMeta = {
    id: "ASK-1",
    title: s.title ?? "Counter",
    track: s.track ?? "change",
    clients: Object.fromEntries(Object.keys(clients).map((k) => [k, { stage: "journeys" as Stage, round: 0, blocked: false, baseSha }])),
    iterations: requests.map((request, i) => ({
      n: i + 1,
      request,
      restartFrom: Object.fromEntries(Object.keys(clients).map((k) => [k, "design" as Stage])),
      ...(i < requests.length - 1 && { journeysWritten: true }),
      createdAt: `2026-12-0${i + 1}T09:00:00.000Z`,
    })),
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
  };
  new ProjectStore(root).saveAsk(meta);
  commit(root, "ask state");
  return { root, baseSha };
}

/** Dependencies are installed once, then cloned into each run (APFS clones are instant). */
function nodeModules(): string {
  const cache = join(EVALS, ".cache", "web");
  if (!existsSync(join(cache, "node_modules"))) {
    mkdirSync(cache, { recursive: true });
    cpSync(join(FIXTURE, "web", "package.json"), join(cache, "package.json"));
    sh(cache, "npm", ["install", "--no-audit", "--no-fund"]);
  }
  return join(cache, "node_modules");
}

function makeProject(c: Case): { root: string; baseSha: string } {
  const root = join(tmpdir(), `agentic-eval-${c.id}-${Math.random().toString(36).slice(2, 8)}`);
  cpSync(FIXTURE, root, { recursive: true, filter: (src) => !src.includes(`${join(FIXTURE, "variants")}`) });
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  // Set up like a real project, so roles have the skills their prompts name (code-review, testing-strategy...).
  const { plugins } = initProject(root, { name: "lists", clients: { web: "web" }, force: true }, loadToolkit());
  for (const p of plugins) sh(root, "claude", ["plugin", "install", p, "--scope", "project"]);
  overlay(root, c.setup.base);
  sh(root, "cp", ["-cR", nodeModules(), join(root, "web", "node_modules")]);
  git(root, "init", "-q");
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "add", "-A");
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "commit", "-qm", "base");
  const baseSha = git(root, "rev-parse", "--short", "HEAD");
  if (c.setup.change.length) {
    overlay(root, c.setup.change);
    if (c.setup.stage === "review") {
      const p = askPaths(root, "ASK-1").client("web").reviewDiff(c.setup.round);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, diffSince(root, baseSha, "web") ?? "");
    }
    git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "add", "-A");
    git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "commit", "-qm", "change");
  }
  const s = c.setup;
  const iterations: AskMeta["iterations"] = [{ n: 1, request: "Let owners share a list by link", restartFrom: { web: "analysis" }, createdAt: "2026-12-01T09:00:00.000Z" }];
  if (s.iteration > 1) iterations.push({ n: 2, request: "Links expire after 24 hours, and owners can extend a link once", restartFrom: { web: "analysis" }, createdAt: "2026-12-02T09:00:00.000Z" });
  const meta: AskMeta = {
    id: "ASK-1",
    title: "Share a list by link",
    track: "change",
    clients: { web: { stage: s.stage as Stage, round: s.round, blocked: false, baseSha, ...(s.iteration > 1 && s.round > 0 && { firstRound: s.round }) } },
    iterations,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
  };
  new ProjectStore(root).saveAsk(meta);
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "add", "-A");
  git(root, "-c", "user.email=e@e", "-c", "user.name=eval", "commit", "-qm", "ask state", "--allow-empty");
  return { root, baseSha };
}

function stageDef(s: Setup): StageDef {
  if (s.stage === "journeys") return JOURNEYS;
  if (s.stage === "review") return reviewDef(s.role as "reviewer-a" | "reviewer-b");
  if (s.stage === "qa") return qaDef("automation");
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

function runTests(root: string, file?: string): { ok: boolean; output: string } {
  try {
    const out = sh(join(root, "web"), "npx", ["vitest", "run", ...(file ? [file] : [])]);
    return { ok: true, output: out.slice(-2000) };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    return { ok: false, output: `${err.stdout ?? ""}${err.stderr ?? ""}`.slice(-3000) };
  }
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
  if (k.productionCodeUnchanged) {
    const prod = changed.filter((f) => !/\.test\.ts$|\/e2e\//.test(f));
    add("The role changed no production code (tests only)", prod.length === 0, prod.join(", ") || `only tests changed: ${changed.join(", ") || "none"}`);
  }
  if (k.testsPass) {
    const t = runTests(root);
    add("The project's whole test suite passes after the run", t.ok, t.output.split("\n").filter((l) => /Tests|FAIL|✓|×/.test(l)).slice(-8).join(" | "));
  }
  if (k.hiddenTestsPass) {
    cpSync(join(FIXTURE, "variants", "share-tests", "web", "src", "share.test.ts"), join(root, "web", "src", "zz-eval-hidden.test.ts"));
    const t = runTests(root, "src/zz-eval-hidden.test.ts");
    add("The spec's acceptance tests (hidden from the role) pass", t.ok, t.output.split("\n").filter((l) => /Tests|FAIL|×|Error/.test(l)).slice(-8).join(" | "));
  }
  if (k.filesChangedAccurate) {
    const listed = new Set(((header?.filesChanged as string[]) ?? []).map(String));
    const missing = changed.filter((f) => !listed.has(f));
    add("filesChanged lists every file the Developer changed", missing.length === 0, missing.length ? `not listed: ${missing.join(", ")}` : `listed: ${[...listed].join(", ")}`);
  }
  if (c.setup.stage === "journeys") out.push(...journeysChecks(k, root, header, changed, log));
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
  const text = await new Promise<string>((resolve, reject) => {
    const child = spawn("claude", ["-p", "--model", GRADER_MODEL, "--output-format", "json", "--tools", ""], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.on("error", reject);
    child.on("exit", () => resolve(out));
    child.stdin.end(prompt);
  });
  try {
    const result = (JSON.parse(text) as { result: string }).result;
    const arr = JSON.parse(result.slice(result.indexOf("["), result.lastIndexOf("]") + 1)) as Expectation[];
    return c.assertions.map((a, i) => ({ text: a, passed: arr[i]?.passed === true, evidence: String(arr[i]?.evidence ?? "") }));
  } catch {
    return c.assertions.map((a) => ({ text: a, passed: false, evidence: `grader output unreadable: ${text.slice(0, 200)}` }));
  }
}

async function runOne(c: Case, toolkitRoot: string, runDir: string) {
  const started = Date.now();
  const { root } = c.setup.fixture === "counter-reflex" ? makeCounterProject(c) : makeProject(c);
  const store = new ProjectStore(root);
  const recorder = new Recorder(new ClaudeRunner());
  const def = stageDef(c.setup);
  const client = def.perClient ? "web" : undefined;
  const meta = store.loadAsk("ASK-1");
  const outcome = await runStage(store, recorder, store.loadConfig(), meta, def, client, { commit: false, toolkitRoot });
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
  const cases = loadCases(values.only);
  const iterDir = join(WORKSPACE, `iteration-${values.iteration}`);
  const jobs: { c: Case; runDir: string }[] = [];
  for (const c of cases) {
    const caseDir = join(iterDir, c.id);
    mkdirSync(caseDir, { recursive: true });
    writeFileSync(join(caseDir, "eval_metadata.json"), JSON.stringify({ eval_name: c.id, prompt: c.prompt, assertions: c.assertions }, null, 2));
    for (let k = 1; k <= Number(values.runs); k++) jobs.push({ c, runDir: join(caseDir, config, `run-${k}`) });
  }
  console.log(`${jobs.length} runs (${cases.length} cases × ${values.runs}), ${config}, prompts from ${relative(TOOLKIT_ROOT, toolkitRoot) || "plugins/"}`);
  if (cases.some((c) => c.setup.fixture === "lists-web")) nodeModules();
  let cost = 0;
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { c, runDir } = jobs[next++]!;
      const t0 = Date.now();
      try {
        const r = await runOne(c, toolkitRoot, runDir);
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
