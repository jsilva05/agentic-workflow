import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { RoleRun, RoleRunner, RunResult } from "./types.js";

/**
 * Pretends to be Claude: writes plausible deliverables so the orchestrator's
 * flow, loops and logging can be exercised without spending tokens.
 * Each output gets the content returned by `content`, or a valid default.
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

const doc = (header: string, title: string) => `---\n${header}\n---\n\n# ${title}\n\nWritten by StubRunner.\n`;

/** A valid deliverable for each known output, recognised by its path. */
export function defaultContent(run: RoleRun, output: string): string {
  if (output.endsWith("tech-note.md")) {
    const clients = /Clients in this project: ([^\n.]+)/.exec(run.task)?.[1]?.split(", ") ?? ["web"];
    return doc(`title: Stub ask\ntrack: full\nclients: [${clients.join(", ")}]`, "Stub tech note");
  }
  if (output.endsWith("journeys.md")) {
    // The files the header lists must exist, so the stub writes them too.
    for (const f of ["contract/Stub.json", "journeys/stub.test.ts", "journeys/fixtures/stub.json"]) {
      mkdirSync(dirname(join(run.cwd, f)), { recursive: true });
      writeFileSync(join(run.cwd, f), f.endsWith(".json") ? "{}\n" : "// Written by StubRunner.\n");
    }
    return doc(`contracts:\n  - "contract/Stub.json"\njourneys:\n  - "journeys/stub.test.ts"\nfixtures:\n  - "journeys/fixtures/stub.json"`, "Stub journeys");
  }
  if (output.endsWith("design/design.md")) return doc(`client: ${run.client}\napproved: true\nmockups: []`, "Stub design");
  if (output.endsWith("implementation-detail.md")) return doc(`client: ${run.client}\nsteps: 3`, "Stub implementation detail");
  const devRound = /\/dev\/round-(\d+)\.md$/.exec(output)?.[1];
  if (devRound) return doc(`client: ${run.client}\nround: ${devRound}\nstatus: done\nfilesChanged: []`, "Stub dev report");
  const review = /\/reviews\/round-(\d+)-(reviewer(?:-[ab])?)\.md$/.exec(output);
  if (review) return doc(`client: ${run.client}\nround: ${review[1]}\nreviewer: ${review[2]}\nverdict: pass\nblocking: 0`, "Stub review");
  const qa = /\/qa\/round-(\d+)-(automation|exploratory)\.md$/.exec(output);
  if (qa) return doc(`client: ${run.client}\nround: ${qa[1]}\nkind: ${qa[2]}\nverdict: pass\nblocking: 0`, "Stub QA report");
  return `# ${output}\n\nWritten by StubRunner for role ${run.role}.\n`;
}
