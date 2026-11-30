import { spawn } from "node:child_process";
import type { RoleRun, RoleRunner, RunResult } from "./types.js";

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
    const args = ["--model", run.model, "--append-system-prompt", run.instructions, run.task];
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

/** `claude -p --output-format json` prints one JSON object with a `usage` field. */
export function readUsage(stdout: string): RunResult["usage"] {
  try {
    const u = (JSON.parse(stdout) as { usage?: { input_tokens?: number; output_tokens?: number } }).usage;
    return u && typeof u.input_tokens === "number" && typeof u.output_tokens === "number"
      ? { inputTokens: u.input_tokens, outputTokens: u.output_tokens }
      : undefined;
  } catch {
    return undefined;
  }
}

function spawnError(e: Error & { code?: string }, bin: string): Error {
  return e.code === "ENOENT" ? new Error(`"${bin}" not found. Install Claude Code, or use --runner stub to try the flow.`) : e;
}
