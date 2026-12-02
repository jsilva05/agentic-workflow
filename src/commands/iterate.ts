import type { AskId } from "../formats/index.js";
import { advance, type AdvanceResult, type EngineOptions } from "../pipeline/engine.js";
import { currentIteration, needsIntake } from "../pipeline/stages.js";
import type { RoleRunner } from "../runner/types.js";
import type { ProjectStore } from "../store.js";

/**
 * Reopen an ask with a change: add an iteration, then move the ask forward,
 * starting with the Architect, who updates the tech note and says where each
 * client restarts. Works on a finished ask or one still in progress.
 */
export async function iterateAsk(store: ProjectStore, runner: RoleRunner, id: AskId, change: string, opts: EngineOptions): Promise<AdvanceResult> {
  const meta = store.loadAsk(id);
  if (needsIntake(meta)) {
    throw new Error(`${id} is still waiting for the Architect. Finish that first with: orchestrator run ${id}`);
  }
  const n = currentIteration(meta).n + 1;
  store.saveAsk({
    ...meta,
    iterations: [...meta.iterations, { n, request: change, createdAt: store.nowIso() }],
    // A blocked client is unblocked: the iteration replans it anyway.
    clients: Object.fromEntries(Object.entries(meta.clients).map(([c, p]) => [c, { ...p, blocked: false }])),
  });
  store.appendEvent(id, { type: "ask.iterated", iteration: n, request: change });
  return advance(store, runner, id, opts);
}
