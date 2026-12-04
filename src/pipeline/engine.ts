import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  askPaths,
  parseDeliverable,
  type AskId,
  type AskMeta,
  type ClientId,
  type ProjectConfig,
  type RoleId,
  type Stage,
} from "../formats/index.js";
import { commitPaths, headSha } from "../git.js";
import { allowedToolsFor, loadInstructions, loadTemplate, modelFor } from "../roles.js";
import type { RoleRunner, RunResult } from "../runner/types.js";
import type { ProjectStore } from "../store.js";
import { runCheckRound } from "./loops.js";
import { INTAKE, STAGES, currentIteration, needsIntake, nextStage, type PlanContext, type StageDef } from "./stages.js";

export interface EngineOptions {
  commit: boolean;
  /** Stop once this stage has completed (for every client that reaches it). */
  stopAfter?: Stage;
  /** Called before each stage starts, e.g. to tell the user what is about to open. */
  onStage?: (stage: Stage, role: RoleId, client?: ClientId) => void;
  /** Where role instructions, templates and permissions come from. Default: this toolkit. Evals point it at a snapshot. */
  toolkitRoot?: string;
}

export interface StageOutcome {
  meta: AskMeta;
  ok: boolean;
  error?: string;
}

/**
 * Run one stage once: start a fresh role process, then trust only the
 * validated header of its primary deliverable.
 */
export async function runStage(
  store: ProjectStore,
  runner: RoleRunner,
  config: ProjectConfig,
  meta: AskMeta,
  def: StageDef,
  client: ClientId | undefined,
  opts: EngineOptions,
): Promise<StageOutcome> {
  const ctx: PlanContext = { root: store.root, meta, config, client };
  const plan = def.plan(ctx);
  const model = modelFor(config, def.role);
  const base = { stage: def.stage, role: def.role, ...(client && { client }) };

  const fail = (error: string): StageOutcome => {
    store.appendEvent(meta.id, { type: "stage.failed", ...base, error });
    const block = (c: string) => ({ ...meta.clients[c]!, blocked: true });
    const clients = client
      ? { ...meta.clients, [client]: block(client) }
      : Object.fromEntries(Object.keys(meta.clients).map((c) => [c, block(c)]));
    return { meta: store.saveAsk({ ...meta, clients }), ok: false, error };
  };

  opts.onStage?.(def.stage, def.role, client);
  const allowedTools = allowedToolsFor(config, client, opts.toolkitRoot);
  store.appendEvent(meta.id, { type: "stage.started", ...base, model, ...(allowedTools.length > 0 && { allowedTools }) });
  const started = Date.now();

  let result: RunResult;
  try {
    result = await runner.run({
      role: def.role,
      model,
      cwd: store.root,
      interactive: def.interactive,
      instructions: loadInstructions(store.root, def.role, client, opts.toolkitRoot),
      allowedTools,
      inputs: plan.inputs,
      outputs: [plan.primary.path, ...plan.extraOutputs],
      ...(client && { client }),
      task: taskMessage(meta, plan, client, opts.toolkitRoot),
    });
  } catch (e) {
    return fail((e as Error).message);
  }

  const primaryAbs = join(store.root, plan.primary.path);
  if (result.exitCode !== 0) return fail(`${def.role} exited with code ${result.exitCode}`);
  if (!existsSync(primaryAbs)) return fail(`${def.role} did not write ${plan.primary.path}`);

  let header: unknown;
  try {
    header = parseDeliverable(readFileSync(primaryAbs, "utf8"), def.header).header;
  } catch (e) {
    return fail(`${plan.primary.path}: ${(e as Error).message}`);
  }
  if (client && (header as { client?: string }).client !== client) {
    return fail(`${plan.primary.path} is for client "${(header as { client?: string }).client}", expected "${client}"`);
  }
  const problem = def.verify?.(header, ctx);
  if (problem) return fail(problem);

  if (def === INTAKE) {
    store.appendEvent(meta.id, { type: "track.set", track: (header as { track: NonNullable<AskMeta["track"]> }).track, by: "architect" });
  }
  const dir = askPaths(store.root, meta.id).dir;
  store.appendEvent(meta.id, {
    type: "stage.completed",
    ...base,
    deliverables: [plan.primary.path, ...plan.extraOutputs, ...(def.extraDeliverables?.(header, ctx) ?? [])]
      .filter((p) => existsSync(join(store.root, p)))
      .map((p) => relative(dir, join(store.root, p))),
    durationMs: Date.now() - started,
    ...(result.usage && { usage: result.usage }),
  });

  const updated = def.apply
    ? def.apply(header, ctx)
    : { ...meta, clients: { ...meta.clients, [client!]: { ...meta.clients[client!]!, stage: nextStage(meta, def.stage), blocked: false } } };
  const saved = store.saveAsk(updated);
  const it = currentIteration(saved);
  if (def === INTAKE && it.n > 1 && it.restartFrom) {
    store.appendEvent(meta.id, { type: "iteration.planned", iteration: it.n, restartFrom: it.restartFrom });
  }

  if (opts.commit) {
    // No commit.created event: it could only be written after its own commit, leaving
    // events.jsonl dirty. Git keeps the commits; their messages start with the ask id.
    commitPaths(store.root, plan.commitPaths, `${meta.id}: ${def.label ? def.label(ctx) : `${def.stage}${client ? ` (${client})` : ""}`}`);
  }
  return { meta: saved, ok: true };
}

export interface AdvanceResult {
  meta: AskMeta;
  /** Why each client stopped where it is. */
  stopped: Record<string, string>;
}

/**
 * Move an ask forward as far as it can go: intake if needed, then each client
 * through its stages, until a client is blocked, done, reaches `stopAfter`,
 * or reaches a stage the engine can't run yet. Interactive stages for all
 * clients run first, so the user isn't called back mid-run. Clients run one
 * after another to keep usage predictable on the Pro plan.
 */
export async function advance(store: ProjectStore, runner: RoleRunner, id: AskId, opts: EngineOptions): Promise<AdvanceResult> {
  const config = store.loadConfig();
  let meta = store.loadAsk(id);

  if (needsIntake(meta)) {
    const r = await runStage(store, runner, config, meta, INTAKE, undefined, opts);
    meta = r.meta;
    if (!r.ok) return { meta, stopped: Object.fromEntries(Object.keys(meta.clients).map((c) => [c, `blocked: ${r.error}`])) };
    if (opts.stopAfter === "intake") return { meta, stopped: Object.fromEntries(Object.keys(meta.clients).map((c) => [c, "stopped after intake"])) };
  }

  // Two passes: first every interactive stage (while the user is at the keyboard),
  // then everything that runs on its own.
  const stopped: Record<string, string> = {};
  for (const interactiveOnly of [true, false]) {
    for (const client of Object.keys(meta.clients)) {
      if (stopped[client]) continue;
      for (;;) {
        const progress = meta.clients[client]!;
        if (progress.blocked) {
          stopped[client] = `blocked at ${progress.stage}`;
          break;
        }
        if (progress.stage === "done") {
          stopped[client] = "done";
          break;
        }
        const stage = progress.stage;
        if (stage === "review" || stage === "qa") {
          if (interactiveOnly) break;
          const r = await runCheckRound(store, runner, config, meta, client, stage, opts);
          meta = r.meta;
          if (r.stop) {
            stopped[client] = r.stop;
            break;
          }
          if (opts.stopAfter === stage) {
            stopped[client] = `stopped after ${stage}`;
            break;
          }
          continue;
        }
        const def = STAGES[stage];
        if (!def) {
          stopped[client] = `waiting at ${stage}: not supported by this version yet`;
          break;
        }
        if (interactiveOnly && !def.interactive) break;
        if (stage === "implementation" && !progress.baseSha) {
          // Remember where the code was before the first round, so reviewers can see the whole change.
          const sha = headSha(store.root);
          if (sha) meta = store.saveAsk({ ...meta, clients: { ...meta.clients, [client]: { ...progress, baseSha: sha } } });
        }
        const r = await runStage(store, runner, config, meta, def, client, opts);
        meta = r.meta;
        if (!r.ok) {
          stopped[client] = `blocked at ${def.stage}: ${r.error}`;
          break;
        }
        if (opts.stopAfter === def.stage) {
          stopped[client] = `stopped after ${def.stage}`;
          break;
        }
      }
    }
  }
  if (Object.values(meta.clients).every((p) => p.stage === "done") && store.loadEvents(id).at(-1)?.type !== "ask.completed") {
    store.appendEvent(id, { type: "ask.completed" });
  }
  // Loop verdicts, blocks and completion are written after the last stage's commit.
  if (opts.commit) commitPaths(store.root, [relative(store.root, askPaths(store.root, id).dir)], `${id}: history`);
  return { meta, stopped };
}

/** Clear blocks so `advance` retries where each client stopped. */
export function unblock(store: ProjectStore, id: AskId): AskMeta {
  const meta = store.loadAsk(id);
  return store.saveAsk({
    ...meta,
    clients: Object.fromEntries(Object.entries(meta.clients).map(([c, p]) => [c, { ...p, blocked: false }])),
  });
}

function taskMessage(meta: AskMeta, plan: ReturnType<StageDef["plan"]>, client?: ClientId, toolkitRoot?: string): string {
  return [
    `${meta.id}: ${meta.title}${client ? ` (${client} client)` : ""}`,
    ``,
    ...plan.notes,
    ``,
    `Read: ${plan.inputs.join(", ")}`,
    `Write ${plan.primary.path}, following this template exactly:`,
    ``,
    loadTemplate(plan.primary.template, toolkitRoot),
  ].join("\n");
}
