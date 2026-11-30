import { advance, unblock, type AdvanceResult, type EngineOptions } from "../pipeline/engine.js";
import type { AskId } from "../formats/index.js";
import type { RoleRunner } from "../runner/types.js";
import type { ProjectStore } from "../store.js";

/** Create an ask, then move it forward as far as it can go (starting with intake). */
export async function newAsk(store: ProjectStore, runner: RoleRunner, request: string, opts: EngineOptions): Promise<AdvanceResult> {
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
  return advance(store, runner, meta.id, opts);
}

/** Resume an ask: clear blocks and move it forward from where each client stopped. */
export async function runAsk(store: ProjectStore, runner: RoleRunner, id: AskId, opts: EngineOptions): Promise<AdvanceResult> {
  unblock(store, id);
  return advance(store, runner, id, opts);
}

function provisionalTitle(request: string): string {
  const oneLine = request.replace(/\s+/g, " ").trim();
  return oneLine.length <= 60 ? oneLine : oneLine.slice(0, 57) + "...";
}
