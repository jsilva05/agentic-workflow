import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  AGENTIC_DIR,
  OVERVIEW_FILE,
  TRACK_STAGES,
  TechNoteHeader,
  askPaths,
  parseDeliverable,
  type AskMeta,
  type ProjectConfig,
} from "../formats/index.js";
import { commitPaths } from "../git.js";
import { loadInstructions, loadTemplate, modelFor } from "../roles.js";
import type { RoleRunner, RunResult } from "../runner/types.js";
import type { ProjectStore } from "../store.js";

export interface StageOutcome {
  meta: AskMeta;
  ok: boolean;
  error?: string;
}

/** Create an ask and run intake with the Architect. */
export async function newAsk(
  store: ProjectStore,
  runner: RoleRunner,
  request: string,
  opts: { commit: boolean },
): Promise<StageOutcome> {
  const config = store.loadConfig();
  const meta = store.createAsk((id, now) => ({
    id,
    title: provisionalTitle(request),
    track: null,
    clients: Object.fromEntries(Object.keys(config.clients).map((c) => [c, { stage: "intake", round: 0, blocked: false }])),
    iterations: [{ n: 1, request, fromStage: "intake", createdAt: now }],
    createdAt: now,
    updatedAt: now,
  }));
  store.appendEvent(meta.id, { type: "ask.created", title: meta.title, request });
  return runIntake(store, runner, meta, config, request, opts);
}

/**
 * Intake: the Architect talks with the user and writes the tech note.
 * The orchestrator then trusts only the tech note's header: title, track and clients.
 */
export async function runIntake(
  store: ProjectStore,
  runner: RoleRunner,
  meta: AskMeta,
  config: ProjectConfig,
  request: string,
  opts: { commit: boolean },
): Promise<StageOutcome> {
  const abs = askPaths(store.root, meta.id);
  const rel = (p: string) => relative(store.root, p);
  const overview = join(AGENTIC_DIR, OVERVIEW_FILE);
  const outputs = [rel(abs.techNote), rel(abs.decisions)];
  const inputs = [overview, ...(existsSync(abs.decisions) ? [rel(abs.decisions)] : [])];
  const model = modelFor(config, "architect");

  store.appendEvent(meta.id, { type: "stage.started", stage: "intake", role: "architect", model });
  const started = Date.now();

  const fail = (error: string): StageOutcome => {
    store.appendEvent(meta.id, { type: "stage.failed", stage: "intake", role: "architect", error });
    const blocked = Object.fromEntries(Object.entries(meta.clients).map(([c, p]) => [c, { ...p, blocked: true }]));
    return { meta: store.saveAsk({ ...meta, clients: blocked }), ok: false, error };
  };

  const task = [
    `New ask ${meta.id}.`,
    ``,
    `Request from the user:`,
    request,
    ``,
    `Clients in this project: ${Object.keys(config.clients).join(", ")}.`,
    ``,
    `Read first: ${inputs.join(", ")}`,
    `When agreed with the user, write:`,
    `- ${outputs[0]}, following this template exactly:`,
    ``,
    loadTemplate("tech-note.md"),
    `- ${outputs[1]}: the decisions made with the user, one bullet each`,
  ].join("\n");

  let result: RunResult;
  try {
    result = await runner.run({
      role: "architect",
      model,
      cwd: store.root,
      interactive: true,
      instructions: loadInstructions(store.root, "architect"),
      inputs,
      outputs,
      task,
    });
  } catch (e) {
    return fail((e as Error).message);
  }

  if (result.exitCode !== 0) return fail(`Architect session exited with code ${result.exitCode}`);
  if (!existsSync(abs.techNote)) return fail(`Architect did not write ${outputs[0]}`);

  let header: TechNoteHeader;
  try {
    header = parseDeliverable(readFileSync(abs.techNote, "utf8"), TechNoteHeader).header;
  } catch (e) {
    return fail(`${outputs[0]}: ${(e as Error).message}`);
  }
  const unknown = header.clients.filter((c) => !(c in config.clients));
  if (unknown.length) return fail(`${outputs[0]} lists clients not in this project: ${unknown.join(", ")}`);

  const next = TRACK_STAGES[header.track][1]!;
  store.appendEvent(meta.id, { type: "track.set", track: header.track, by: "architect" });
  store.appendEvent(meta.id, {
    type: "stage.completed",
    stage: "intake",
    role: "architect",
    deliverables: outputs.filter((o) => existsSync(join(store.root, o))).map((o) => relative(abs.dir, join(store.root, o))),
    durationMs: Date.now() - started,
    ...(result.usage && { usage: result.usage }),
  });

  const saved = store.saveAsk({
    ...meta,
    title: header.title,
    track: header.track,
    clients: Object.fromEntries(header.clients.map((c) => [c, { stage: next, round: 0, blocked: false }])),
  });

  if (opts.commit) {
    const sha = commitPaths(store.root, [rel(abs.dir), overview], `${meta.id}: intake (${header.title})`);
    if (sha) store.appendEvent(meta.id, { type: "commit.created", sha, message: `${meta.id}: intake` });
  }
  return { meta: saved, ok: true };
}

function provisionalTitle(request: string): string {
  const oneLine = request.replace(/\s+/g, " ").trim();
  return oneLine.length <= 60 ? oneLine : oneLine.slice(0, 57) + "...";
}
