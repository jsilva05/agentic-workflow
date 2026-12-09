import type { Usage } from "../formats/events.js";
import type { ClientId, Effort, Model, RoleId } from "../formats/index.js";

/** Everything a role run needs. Paths are relative to the project root. */
export interface RoleRun {
  role: RoleId;
  client?: ClientId;
  model: Model;
  /** Claude Code's effort level; the model's default when absent. */
  effort?: Effort;
  /** Project root; the Claude Code process runs here. */
  cwd: string;
  /** The role's instructions (toolkit role + project overrides), appended to Claude Code's system prompt. */
  instructions: string;
  /** Claude Code permission rules the role may use without approval, e.g. "Bash(npm test *)". */
  allowedTools: string[];
  /** First message to the role: the task, which files to read and which to write. */
  task: string;
  /** Files the role must read. Nothing else from earlier stages is passed on. */
  inputs: string[];
  /** Files the role must write; checked after the run. */
  outputs: string[];
  /** Interactive roles talk to the user in the terminal; headless ones run with `claude -p`. */
  interactive: boolean;
  /**
   * Interactive roles: true once the role's work is done and approved (its deliverable valid and
   * approved, written in this session). The runner then ends the session itself, so the user
   * doesn't have to exit it.
   */
  finished?: () => boolean;
}

export interface RunResult {
  /** Process exit code (0 = ok). The orchestrator still checks the outputs exist. */
  exitCode: number;
  usage?: Usage;
  /** Claude Code's transcript of the run, when the runner knows where it is. */
  transcriptPath?: string;
  /** Set when the account hit its usage limit: Claude Code's message, e.g. "You've hit your 5-hour limit · resets 8:10pm". */
  usageLimit?: string;
  /** The runner ended the role: its deliverable was written and it sat idle (e.g. waiting on a server it left running). */
  endedIdle?: boolean;
}

/** Runs one role in a fresh process. Swappable so the pipeline can be tested without Claude. */
export interface RoleRunner {
  run(run: RoleRun): Promise<RunResult>;
}
