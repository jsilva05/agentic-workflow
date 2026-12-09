import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { RoleRun, RoleRunner, RunResult } from "./types.js";
// Note: `-p <task>` comes first in headless args, so a trailing multi-value flag can't swallow it.

/**
 * Runs each role as its own `claude` process: a fresh context every time,
 * billed to whatever account Claude Code is logged in with.
 */
export class ClaudeRunner implements RoleRunner {
  constructor(
    private readonly bin = process.env.AGENTIC_CLAUDE_BIN ?? "claude",
    /** How long a headless role may sit idle after writing its deliverable before it's ended (see headless). */
    private readonly idleMs = Number(process.env.AGENTIC_IDLE_MS ?? 120_000),
    /** How quiet an interactive session must be, once its work is approved, before it's ended (see interactive). */
    private readonly settleMs = Number(process.env.AGENTIC_SETTLE_MS ?? 8_000),
  ) {}

  run(run: RoleRun): Promise<RunResult> {
    return run.interactive ? this.interactive(run) : this.headless(run);
  }

  /**
   * Hands the terminal to Claude Code; resolves when you end the session.
   * Interactive sessions print no usage, so the session id is fixed up front
   * and usage is read from the session's transcript afterwards.
   */
  private interactive(run: RoleRun): Promise<RunResult> {
    const sessionId = randomUUID();
    const args = [...allowedToolsArgs(run), ...effortArgs(run), "--session-id", sessionId, "--model", run.model, "--append-system-prompt", run.instructions, run.task];
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { cwd: run.cwd, stdio: "inherit" });
      const transcript = transcriptPath(run.cwd, sessionId);
      const primary = run.outputs[0] ? join(run.cwd, run.outputs[0]) : undefined;
      let ended = false;
      // Once the work is approved and the role has said its last words, end the session the way
      // the user would (Ctrl+C twice), instead of waiting for them to type /exit.
      const watch = run.finished
        ? setInterval(() => {
            if (ended || child.pid === undefined || !primary || !run.finished!()) return;
            if (Date.now() - Math.max(mtime(primary), mtime(transcript)) < this.settleMs) return;
            ended = true;
            clearInterval(watch);
            process.stdout.write("\n▶ Approved: ending the session and carrying on.\n");
            child.kill("SIGINT");
            setTimeout(() => child.kill("SIGINT"), 400).unref();
            setTimeout(() => child.exitCode === null && child.kill("SIGTERM"), 5000).unref();
          }, 1000)
        : undefined;
      child.on("error", (e) => {
        clearInterval(watch);
        reject(spawnError(e, this.bin));
      });
      child.on("exit", (code) => {
        clearInterval(watch);
        const usageLimit = readUsageLimit("", transcript);
        // Ended by us once approved: a normal finish, whatever the signal's exit code.
        resolve({ exitCode: ended ? 0 : (code ?? 1), usage: readSessionUsage(transcript), transcriptPath: transcript, ...(usageLimit && { usageLimit }), ...(ended && { endedIdle: true }) });
      });
    });
  }

  /** Runs `claude -p` and reads usage from its JSON result. */
  private headless(run: RoleRun): Promise<RunResult> {
    const sessionId = randomUUID();
    const args = [
      "-p",
      run.task,
      "--session-id",
      sessionId,
      "--model",
      run.model,
      "--append-system-prompt",
      run.instructions,
      "--output-format",
      "json",
      "--permission-mode",
      "acceptEdits",
      ...effortArgs(run),
      ...allowedToolsArgs(run),
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { cwd: run.cwd, stdio: ["ignore", "pipe", "inherit"] });
      const transcript = transcriptPath(run.cwd, sessionId);
      const primary = run.outputs[0] ? join(run.cwd, run.outputs[0]) : undefined;
      let out = "";
      let endedIdle = false;
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      // Claude Code waits for a session's background commands before it exits. A role that leaves
      // a dev server running would never end, and the run with it. So once the deliverable is
      // written and nothing has happened for a while, the role is done: end it and what it started.
      const watch = setInterval(() => {
        if (!primary || !existsSync(primary) || child.pid === undefined) return;
        if (Date.now() - Math.max(mtime(primary), mtime(transcript)) < this.idleMs) return;
        endedIdle = true;
        clearInterval(watch);
        endTree(child.pid);
      }, Math.min(5000, Math.max(200, this.idleMs / 4)));
      child.on("error", (e) => {
        clearInterval(watch);
        reject(spawnError(e, this.bin));
      });
      child.on("exit", (code) => {
        clearInterval(watch);
        if (endedIdle) {
          // No JSON result when it's ended this way: the transcript has the running totals.
          resolve({ exitCode: 0, usage: readUsage(out) ?? readSessionUsage(transcript), transcriptPath: transcript, endedIdle: true });
          return;
        }
        const usageLimit = code === 0 ? undefined : readUsageLimit(out, transcript);
        resolve({ exitCode: code ?? 1, usage: readUsage(out), transcriptPath: transcript, ...(usageLimit && { usageLimit }) });
      });
    });
  }
}

/**
 * `claude -p --output-format json` prints one JSON object with `usage` and `total_cost_usd`.
 * Most input is cache reads and writes, so `input_tokens` alone undercounts by orders of magnitude.
 */
export function readUsage(stdout: string): RunResult["usage"] {
  try {
    const r = JSON.parse(stdout) as { total_cost_usd?: unknown; usage?: Record<string, unknown> };
    const u = r.usage;
    if (!u || typeof u.input_tokens !== "number" || typeof u.output_tokens !== "number") return undefined;
    const num = (v: unknown) => (typeof v === "number" ? v : undefined);
    const cacheReadTokens = num(u.cache_read_input_tokens);
    const cacheWriteTokens = num(u.cache_creation_input_tokens);
    const costUsd = num(r.total_cost_usd);
    return {
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      ...(cacheReadTokens !== undefined && { cacheReadTokens }),
      ...(cacheWriteTokens !== undefined && { cacheWriteTokens }),
      ...(costUsd !== undefined && { costUsd }),
    };
  } catch {
    return undefined;
  }
}

const LIMIT_TEXT = /hit your .*limit|usage limit/i;

/**
 * Claude Code's message when the account hit its usage limit, or undefined. Its transcript
 * marks the synthetic reply with `apiError: "usage_limit_reached"`; the `-p` JSON result
 * carries the same text. Neither is a public format, so both are read defensively.
 */
export function readUsageLimit(stdout: string, transcript?: string): string | undefined {
  try {
    const r = JSON.parse(stdout) as { is_error?: unknown; result?: unknown };
    if (r.is_error === true && typeof r.result === "string" && LIMIT_TEXT.test(r.result)) return r.result.trim();
  } catch {
    /* not JSON: look in the transcript */
  }
  if (!transcript || !existsSync(transcript)) return undefined;
  for (const line of readFileSync(transcript, "utf8").split("\n")) {
    if (!line.includes("usage_limit_reached")) continue;
    try {
      const entry = JSON.parse(line) as { apiError?: unknown; message?: { content?: { type?: string; text?: string }[] } };
      if (entry.apiError !== "usage_limit_reached") continue;
      const text = entry.message?.content?.find((c) => c.type === "text")?.text?.trim();
      return text || "usage limit reached";
    } catch {
      /* a torn line */
    }
  }
  return undefined;
}

/**
 * Where Claude Code keeps a session's transcript: one folder per working directory,
 * named after its absolute path with every other character than letters and digits as "-".
 */
export function transcriptPath(cwd: string, sessionId: string, configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")): string {
  // Symlinks resolved, as the process sees its cwd (e.g. /tmp is /private/tmp on macOS).
  const dir = existsSync(cwd) ? realpathSync(cwd) : resolve(cwd);
  return join(configDir, "projects", dir.replace(/[^A-Za-z0-9]/g, "-"), `${sessionId}.jsonl`);
}

/** The running totals Claude Code writes into a transcript. Not a public format, so read defensively. */
const CostState = z.object({
  type: z.literal("cost-state"),
  totalCostUSD: z.number().min(0),
  modelUsage: z.record(
    z.string(),
    z.object({
      inputTokens: z.number().int().min(0),
      outputTokens: z.number().int().min(0),
      cacheReadInputTokens: z.number().int().min(0).default(0),
      cacheCreationInputTokens: z.number().int().min(0).default(0),
    }),
  ),
});

/** Usage of an interactive session from the last `cost-state` line of its transcript, if any. */
export function readSessionUsage(file: string): RunResult["usage"] {
  if (!existsSync(file)) return undefined;
  let state: z.infer<typeof CostState> | undefined;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.includes('"cost-state"')) continue;
    try {
      const parsed = CostState.safeParse(JSON.parse(line));
      if (parsed.success) state = parsed.data;
    } catch {
      /* a torn line: keep the last good one */
    }
  }
  if (!state) return undefined;
  const models = Object.values(state.modelUsage);
  const sum = (k: keyof (typeof models)[number]) => models.reduce((n, m) => n + m[k], 0);
  return {
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    cacheReadTokens: sum("cacheReadInputTokens"),
    cacheWriteTokens: sum("cacheCreationInputTokens"),
    costUsd: state.totalCostUSD,
  };
}

const mtime = (p: string) => (existsSync(p) ? statSync(p).mtimeMs : 0);

/** Every process started under `pid`, deepest first, from the process table. */
export function descendants(pid: number): number[] {
  let table: string;
  try {
    table = execFileSync("ps", ["-Ao", "pid=,ppid="], { encoding: "utf8" });
  } catch {
    return [];
  }
  const children = new Map<number, number[]>();
  for (const line of table.trim().split("\n")) {
    const [p, pp] = line.trim().split(/\s+/).map(Number);
    if (!p || pp === undefined) continue;
    children.set(pp, [...(children.get(pp) ?? []), p]);
  }
  const out: number[] = [];
  const walk = (p: number) => {
    for (const c of children.get(p) ?? []) {
      walk(c);
      out.push(c);
    }
  };
  walk(pid);
  return out;
}

/** Ends a process and everything it started (a dev server in the background, say): TERM, then KILL. */
export function endTree(pid: number) {
  const all = [...descendants(pid), pid];
  const signal = (s: NodeJS.Signals) => all.forEach((p) => { try { process.kill(p, s); } catch { /* gone */ } });
  signal("SIGTERM");
  setTimeout(() => signal("SIGKILL"), 3000).unref();
}

const effortArgs = (run: Pick<RoleRun, "effort">) => (run.effort ? ["--effort", run.effort] : []);

/**
 * One `--allowedTools` per rule: rules contain spaces ("Bash(npm run *)"), and the flag
 * takes several values, so each must be its own argument and never be last before the task.
 */
export function allowedToolsArgs(run: Pick<RoleRun, "allowedTools">): string[] {
  return run.allowedTools.flatMap((rule) => ["--allowedTools", rule]);
}

function spawnError(e: Error & { code?: string }, bin: string): Error {
  return e.code === "ENOENT" ? new Error(`"${bin}" not found. Install Claude Code, or use --runner stub to try the flow.`) : e;
}
