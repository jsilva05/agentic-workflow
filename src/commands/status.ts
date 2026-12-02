import type { AgenticEvent, AskId, AskMeta, Usage } from "../formats/index.js";
import type { ProjectStore } from "../store.js";

/** One line per ask: id, track, title, where each client stands. */
export function summary(store: ProjectStore): string {
  const ids = store.listAskIds();
  if (ids.length === 0) return 'No asks yet. Start one with: orchestrator new "<request>"';
  return ids
    .map((id) => {
      const m = store.loadAsk(id);
      return `${m.id.padEnd(7)} ${(m.track ?? "-").padEnd(6)} ${m.title}\n${" ".repeat(15)}${clientsLine(m)}`;
    })
    .join("\n");
}

/** One ask in detail: state per client, then its history. */
export function detail(store: ProjectStore, id: AskId): string {
  const m = store.loadAsk(id);
  const lines = [
    `${m.id}: ${m.title}`,
    `Track: ${m.track ?? "not set yet"} · iteration ${m.iterations.length} · updated ${m.updatedAt}`,
    `Clients: ${clientsLine(m)}`,
    ``,
    `History:`,
    ...store.loadEvents(id).map(describe),
  ];
  return lines.join("\n");
}

function clientsLine(m: AskMeta): string {
  return Object.entries(m.clients)
    .map(([c, p]) => `${c}: ${p.stage}${p.round ? ` (round ${p.round})` : ""}${p.blocked ? " BLOCKED" : ""}`)
    .join(" · ");
}

function describe(e: AgenticEvent): string {
  const t = e.ts.slice(0, 16).replace("T", " ");
  const who = (role: string, client?: string) => (client ? `${role}/${client}` : role);
  const text = (() => {
    switch (e.type) {
      case "ask.created": return `created: ${e.request}`;
      case "ask.iterated": return `iteration ${e.iteration}: ${e.request}`;
      case "iteration.planned": return `iteration ${e.iteration} restarts ${Object.entries(e.restartFrom).map(([c, s]) => `${c} at ${s}`).join(", ")}`;
      case "track.set": return `track set to ${e.track} by ${e.by}`;
      case "stage.started": return `${e.stage} started (${who(e.role, e.client)}, ${e.model})`;
      case "stage.completed": return `${e.stage} done (${who(e.role, e.client)}) → ${e.deliverables.join(", ") || "no files"}${e.usage ? ` · ${usageText(e.usage)}` : ""}`;
      case "stage.failed": return `${e.stage} FAILED (${who(e.role, e.client)}): ${e.error}`;
      case "loop.round": return `${e.loop} round ${e.round} (${e.client}): ${e.verdict}, ${e.blockingFindings} blocking`;
      case "loop.escalated": return `${e.loop} loop (${e.client}) stopped after ${e.rounds} rounds: needs you`;
      case "decision.recorded": return `decision (${e.role}): ${e.summary}`;
      case "commit.created": return `commit ${e.sha}: ${e.message}`;
      case "ask.completed": return `completed`;
    }
  })();
  return `  ${t}  ${text}`;
}

/** Total tokens a role used, cached input included, plus Claude Code's cost estimate. */
function usageText(u: Usage): string {
  const total = u.inputTokens + u.outputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0);
  const cost = u.costUsd === undefined ? "" : ` (~$${u.costUsd.toFixed(2)})`;
  return `${total.toLocaleString("en-US")} tokens${cost}`;
}
