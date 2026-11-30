import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { RoleRun, RoleRunner, RunResult } from "./types.js";

/**
 * Pretends to be Claude: writes plausible deliverables so the orchestrator's
 * flow, loops and logging can be exercised without spending tokens.
 * Each output gets the content returned by `content`, or a generic placeholder.
 */
export class StubRunner implements RoleRunner {
  readonly runs: RoleRun[] = [];

  constructor(private readonly content: (run: RoleRun, output: string) => string | undefined = defaultContent) {}

  async run(run: RoleRun): Promise<RunResult> {
    this.runs.push(run);
    for (const out of run.outputs) {
      const text = this.content(run, out);
      if (text === undefined) continue; // simulate a role that forgot a deliverable
      mkdirSync(dirname(join(run.cwd, out)), { recursive: true });
      writeFileSync(join(run.cwd, out), text);
    }
    return { exitCode: 0, usage: { inputTokens: 1000, outputTokens: 200 } };
  }
}

/** Default stub deliverables: a valid tech note listing every client in the task, placeholders otherwise. */
export function defaultContent(run: RoleRun, output: string): string {
  if (output.endsWith("tech-note.md")) {
    const clients = /Clients in this project: ([^\n.]+)/.exec(run.task)?.[1]?.split(", ") ?? ["web"];
    return `---\ntitle: Stub ask\ntrack: full\nclients: [${clients.join(", ")}]\n---\n\n# Stub tech note\n\nWritten by StubRunner.\n`;
  }
  return `# ${output}\n\nWritten by StubRunner for role ${run.role}.\n`;
}
