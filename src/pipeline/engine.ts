import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  askPaths,
  parseDeliverable,
  type AskId,
  type AskMeta,
  type ClientId,
  type ProjectConfig,
  type RoleId,
  Stage,
} from "../formats/index.js";
import { commitPaths, headSha, uncommittedFiles } from "../git.js";
import { allowedToolsFor, effortFor, loadInstructions, loadTemplate, modelFor } from "../roles.js";
import type { RoleRunner, RunResult } from "../runner/types.js";
import type { ProjectStore } from "../store.js";
import { runCheckRound } from "./loops.js";
import { BunJourneyRunner, journeysWritten, runGate, runParity, type JourneyRunner } from "./journeys.js";
import { INTAKE, JOURNEYS, STAGES, currentIteration, needsIntake, nextStage, type PlanContext, type StageDef } from "./stages.js";

export interface EngineOptions {
  commit: boolean;
  /** Stop once this stage has completed (for every client that reaches it). */
  stopAfter?: Stage;
  /** Called before each stage starts, e.g. to tell the user what is about to open. */
  onStage?: (stage: Stage, role: RoleId, client?: ClientId) => void;
  /** Where role instructions, templates and permissions come from. Default: this toolkit. Evals point it at a snapshot. */
  toolkitRoot?: string;
  /** Runs a client's journeys for the gate and parity. Default: `bun run --cwd journeys test:<client>`. */
  journeys?: JourneyRunner;
  /** The project's dashboard, when it's running: interactive roles point the user there. */
  dashboardUrl?: string;
}

/**
 * The account hit its usage limit. Every role after it would fail the same way, so the
 * whole run stops, and `orchestrator run` picks it up again after the reset.
 */
export class UsageLimitReached extends Error {
  constructor(readonly limit: string) {
    super(`usage limit: ${limit}`);
  }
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
  const ctx: PlanContext = { root: store.root, meta, config, client, ...(opts.dashboardUrl && { dashboardUrl: opts.dashboardUrl }) };
  const plan = def.plan(ctx);
  const model = modelFor(config, def.role);
  const effort = effortFor(config, def.role);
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
  // An interactive role is finished once its deliverable, written in this session, is valid,
  // checks out and says approved: true. The runner then ends the session for the user.
  const sessionStart = Date.now();
  const finished = def.interactive
    ? () => {
        const path = join(store.root, plan.primary.path);
        if (!existsSync(path) || statSync(path).mtimeMs < sessionStart) return false;
        try {
          const header = parseDeliverable(readFileSync(path, "utf8"), def.header).header as { approved?: unknown };
          return header.approved === true && !def.verify?.(header, ctx);
        } catch {
          return false;
        }
      }
    : undefined;
  const allowedTools = allowedToolsFor(config, client, opts.toolkitRoot);
  store.appendEvent(meta.id, { type: "stage.started", ...base, model, ...(effort && { effort }), ...(allowedTools.length > 0 && { allowedTools }) });
  const started = Date.now();

  let result: RunResult;
  try {
    result = await runner.run({
      role: def.role,
      model,
      ...(effort && { effort }),
      cwd: store.root,
      interactive: def.interactive,
      ...(finished && { finished }),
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
  // An interactive session can hit the limit and still end cleanly; it only matters if the work didn't get done.
  if (result.usageLimit && (result.exitCode !== 0 || !existsSync(primaryAbs))) {
    // Close the started stage without blocking the client: nothing is wrong with the work.
    store.appendEvent(meta.id, { type: "stage.failed", ...base, error: `usage limit: ${result.usageLimit}` });
    throw new UsageLimitReached(result.usageLimit);
  }
  if (result.exitCode !== 0) return fail(`${def.role} exited with code ${result.exitCode}`);
  if (!existsSync(primaryAbs)) return fail(`${def.role} did not write ${plan.primary.path}`);

  const accepted = acceptDeliverable(store, meta, def, client, ctx, plan, { durationMs: Date.now() - started, ...(result.usage && { usage: result.usage }) }, opts);
  return accepted.ok ? accepted : fail(accepted.error);
}

/**
 * Trust a stage's primary deliverable once its header is valid and checks out: record the stage
 * as completed, move the ask on, commit. On a problem, changes nothing and says what's wrong.
 * runStage uses it after a role's run; `orchestrator approve` after the user approves a design.
 */
export function acceptDeliverable(
  store: ProjectStore,
  meta: AskMeta,
  def: StageDef,
  client: ClientId | undefined,
  ctx: PlanContext,
  plan: ReturnType<StageDef["plan"]>,
  run: { durationMs: number; usage?: RunResult["usage"] },
  opts: Pick<EngineOptions, "commit">,
  label?: string,
): { ok: true; meta: AskMeta } | { ok: false; error: string } {
  const base = { stage: def.stage, role: def.role, ...(client && { client }) };
  const primaryAbs = join(store.root, plan.primary.path);
  let header: unknown;
  try {
    header = parseDeliverable(readFileSync(primaryAbs, "utf8"), def.header).header;
  } catch (e) {
    return { ok: false, error: `${plan.primary.path}: ${(e as Error).message}` };
  }
  if (client && (header as { client?: string }).client !== client) {
    return { ok: false, error: `${plan.primary.path} is for client "${(header as { client?: string }).client}", expected "${client}"` };
  }
  const problem = def.verify?.(header, ctx);
  if (problem) return { ok: false, error: problem };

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
    durationMs: run.durationMs,
    ...(run.usage && { usage: run.usage }),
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
    commitPaths(store.root, plan.commitPaths, `${meta.id}: ${label ?? (def.label ? def.label(ctx) : `${def.stage}${client ? ` (${client})` : ""}`)}`);
  }
  return { ok: true, meta: saved };
}

export interface AdvanceResult {
  meta: AskMeta;
  /** Why each client stopped where it is. */
  stopped: Record<string, string>;
  /** Files left uncommitted when the run stopped: no stage claimed them. Only when committing. */
  leftovers?: string[];
}

/**
 * Move an ask forward as far as it can go. Intake first if needed; then every client's
 * interactive stages (design) while the user is at the keyboard; then everything that runs on
 * its own, in rounds until nothing moves:
 * - the journeys stage, once per iteration, as soon as no client is still before it;
 * - each client in turn, as far as it can go (analysis, implementation, the journeys gate,
 *   review, QA) until it's blocked, stopped, or waiting at parity;
 * - parity, once every client is at parity or done.
 * Clients run one after another to keep usage predictable on the Pro plan.
 */
export async function advance(store: ProjectStore, runner: RoleRunner, id: AskId, opts: EngineOptions): Promise<AdvanceResult> {
  try {
    return await advanceRounds(store, runner, id, opts);
  } catch (e) {
    if (!(e instanceof UsageLimitReached)) throw e;
    const meta = store.loadAsk(id);
    return finish(store, id, meta, Object.fromEntries(Object.keys(meta.clients).map((c) => [c, `paused: ${e.message}`])), opts);
  }
}

async function advanceRounds(store: ProjectStore, runner: RoleRunner, id: AskId, opts: EngineOptions): Promise<AdvanceResult> {
  const config = store.loadConfig();
  const journeys = opts.journeys ?? new BunJourneyRunner();
  let meta = store.loadAsk(id);
  const all = () => Object.keys(meta.clients);

  if (needsIntake(meta)) {
    const r = await runStage(store, runner, config, meta, INTAKE, undefined, opts);
    meta = r.meta;
    if (!r.ok) return finish(store, id, meta, Object.fromEntries(all().map((c) => [c, `blocked: ${r.error}`])), opts);
    if (opts.stopAfter === "intake") return finish(store, id, meta, Object.fromEntries(all().map((c) => [c, "stopped after intake"])), opts);
  }

  const stopped: Record<string, string> = {};

  // 1. Interactive stages, for every client, while the user is here.
  for (const client of all()) {
    for (;;) {
      const progress = meta.clients[client]!;
      if (progress.blocked) {
        stopped[client] = `blocked at ${progress.stage}`;
        break;
      }
      const def = STAGES[progress.stage];
      if (!def?.interactive || !def.perClient) break;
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

  // 2. Everything that runs on its own, until nothing moves.
  for (let moved = true; moved; ) {
    moved = false;

    // The shared journeys: once per iteration, when every active client has reached them.
    const active = all().filter((c) => meta.clients[c]!.stage !== "done");
    if (!journeysWritten(meta) && active.length > 0 && active.every((c) => isAtOrAfter(meta.clients[c]!.stage, "journeys") && !stopped[c])) {
      const r = await runStage(store, runner, config, meta, JOURNEYS, undefined, opts);
      meta = r.meta;
      moved = true;
      if (!r.ok) {
        for (const c of active) stopped[c] = `blocked at journeys: ${r.error}`;
        break;
      }
      if (opts.stopAfter === "journeys") {
        for (const c of active) stopped[c] = "stopped after journeys";
        break;
      }
    }

    for (const client of all()) {
      for (;;) {
        if (stopped[client]) break;
        const progress = meta.clients[client]!;
        const stage = progress.stage;
        if (progress.blocked) {
          stopped[client] = `blocked at ${stage}`;
          break;
        }
        // Done, waiting at parity, or waiting for this iteration's journeys (or its own interactive stage).
        if (stage === "done" || stage === "parity" || !journeysWritten(meta) || !isAtOrAfter(stage, "analysis")) break;

        moved = true;
        if (stage === "gate") {
          const r = runGate(store, config, meta, client, journeys);
          meta = r.meta;
          if (r.stop) stopped[client] = r.stop;
        } else if (stage === "review" || stage === "qa") {
          const r = await runCheckRound(store, runner, config, meta, client, stage, opts);
          meta = r.meta;
          if (r.stop) stopped[client] = r.stop;
        } else {
          const def = STAGES[stage];
          if (!def) {
            stopped[client] = `waiting at ${stage}: not supported by this version yet`;
            break;
          }
          if (stage === "implementation" && !progress.baseSha) {
            // Remember where the code was before the iteration's first round, so reviewers see the whole change.
            const sha = headSha(store.root);
            if (sha) meta = store.saveAsk({ ...meta, clients: { ...meta.clients, [client]: { ...progress, baseSha: sha } } });
          }
          const r = await runStage(store, runner, config, meta, def, client, opts);
          meta = r.meta;
          if (!r.ok) stopped[client] = `blocked at ${def.stage}: ${r.error}`;
        }
        if (!stopped[client] && opts.stopAfter === stage) stopped[client] = `stopped after ${stage}`;
      }
    }

    // Parity: the same journeys on every client, once all of them are ready.
    const atParity = all().filter((c) => meta.clients[c]!.stage === "parity");
    if (atParity.length > 0 && all().every((c) => ["parity", "done"].includes(meta.clients[c]!.stage))) {
      const r = runParity(store, config, meta, journeys);
      meta = r.meta;
      Object.assign(stopped, r.stopped);
      moved = true;
    }
  }

  for (const c of all()) {
    if (stopped[c]) continue;
    const stage = meta.clients[c]!.stage;
    stopped[c] =
      stage === "done" ? "done"
      : stage === "parity" ? "waiting at parity for the other clients"
      : !journeysWritten(meta) ? "waiting for the journeys stage"
      : `waiting at ${stage}`;
  }
  return finish(store, id, meta, stopped, opts);
}

const isAtOrAfter = (stage: Stage, than: Stage) => Stage.options.indexOf(stage) >= Stage.options.indexOf(than);

function finish(store: ProjectStore, id: AskId, meta: AskMeta, stopped: Record<string, string>, opts: EngineOptions): AdvanceResult {
  if (Object.values(meta.clients).every((p) => p.stage === "done") && store.loadEvents(id).at(-1)?.type !== "ask.completed") {
    store.appendEvent(id, { type: "ask.completed" });
  }
  // Loop verdicts, blocks and completion are written after the last stage's commit.
  if (!opts.commit) return { meta, stopped };
  commitPaths(store.root, [relative(store.root, askPaths(store.root, id).dir)], `${id}: history`);
  return { meta, stopped, leftovers: uncommittedFiles(store.root) ?? [] };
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
    `If you start anything in the background (a dev server, a watcher), stop it before you finish: the orchestrator waits for your session to end, and a server left running holds it up.`,
    `Write ${plan.primary.path}, following this template exactly:`,
    ``,
    loadTemplate(plan.primary.template, toolkitRoot),
  ].join("\n");
}
