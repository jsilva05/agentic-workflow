import { spawn } from "node:child_process";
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

  /** Hands the terminal to Claude Code; resolves when you end the session. */
  private interactive(run: RoleRun): Promise<RunResult> {
    const args = [...allowedToolsArgs(run), "--model", run.model, "--append-system-prompt", run.instructions, run.task];
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { cwd: run.cwd, stdio: "inherit" });
      child.on("error", (e) => reject(spawnError(e, this.bin)));
      child.on("exit", (code) => resolve({ exitCode: code ?? 1 }));
    });
  }

  /** Runs `claude -p` and reads usage from its JSON result. */
  private headless(run: RoleRun): Promise<RunResult> {
    const args = [
      "-p",
      run.task,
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
      child.on("exit", (code) => resolve({ exitCode: code ?? 1, usage: readUsage(out) }));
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
 * One `--allowedTools` per rule: rules contain spaces ("Bash(npm run *)"), and the flag
 * takes several values, so each must be its own argument and never be last before the task.
 */
export function allowedToolsArgs(run: Pick<RoleRun, "allowedTools">): string[] {
  return run.allowedTools.flatMap((rule) => ["--allowedTools", rule]);
}

function spawnError(e: Error & { code?: string }, bin: string): Error {
  return e.code === "ENOENT" ? new Error(`"${bin}" not found. Install Claude Code, or use --runner stub to try the flow.`) : e;
}
