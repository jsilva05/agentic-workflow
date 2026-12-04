import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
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
  constructor(private readonly bin = process.env.AGENTIC_CLAUDE_BIN ?? "claude") {}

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
    const args = [...allowedToolsArgs(run), "--session-id", sessionId, "--model", run.model, "--append-system-prompt", run.instructions, run.task];
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { cwd: run.cwd, stdio: "inherit" });
      child.on("error", (e) => reject(spawnError(e, this.bin)));
      child.on("exit", (code) => {
        const transcript = transcriptPath(run.cwd, sessionId);
        resolve({ exitCode: code ?? 1, usage: readSessionUsage(transcript), transcriptPath: transcript });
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
      ...allowedToolsArgs(run),
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { cwd: run.cwd, stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.on("error", (e) => reject(spawnError(e, this.bin)));
      child.on("exit", (code) => resolve({ exitCode: code ?? 1, usage: readUsage(out), transcriptPath: transcriptPath(run.cwd, sessionId) }));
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
