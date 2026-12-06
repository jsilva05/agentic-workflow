import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { askPaths, type AskId, type AskMeta, type ClientId } from "../formats/index.js";
import { acceptDeliverable } from "../pipeline/engine.js";
import { DESIGN, type PlanContext } from "../pipeline/stages.js";
import type { ProjectStore } from "../store.js";

/**
 * The user approves a client's design outside the Designer's session (after looking at it on
 * the dashboard): sets `approved: true` in its design.md and completes the design stage, so
 * `orchestrator run` carries on from the next stage. Throws with what's wrong otherwise.
 */
export function approveDesign(store: ProjectStore, id: AskId, client: ClientId, opts: { commit: boolean }): AskMeta {
  const meta = store.loadAsk(id);
  const progress = meta.clients[client];
  if (!progress) throw new Error(`${id} has no client "${client}". Its clients: ${Object.keys(meta.clients).join(", ")}`);
  if (progress.stage !== "design") throw new Error(`${client} isn't waiting for a design approval: it's at ${progress.stage}`);
  const doc = askPaths(store.root, id).client(client).designDoc;
  if (!existsSync(doc)) throw new Error(`There's no design to approve yet: ${client}'s Designer hasn't written design.md. Resume with: orchestrator run ${id}`);

  const text = readFileSync(doc, "utf8");
  const header = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!header || !/^approved:/m.test(header[1]!)) throw new Error(`${doc} has no "approved:" line in its header`);
  const approved = text.replace(header[0], `---\n${header[1]!.replace(/^approved:.*$/m, "approved: true")}\n---`);

  const ctx: PlanContext = { root: store.root, meta, config: store.loadConfig(), client };
  writeFileSync(doc, approved);
  const result = acceptDeliverable(store, meta, DESIGN, client, ctx, DESIGN.plan(ctx), { durationMs: 0 }, opts, `design (${client}), approved by the user`);
  if (!result.ok) {
    writeFileSync(doc, text); // leave the file as it was
    throw new Error(`Can't approve ${client}'s design: ${result.error}`);
  }
  return result.meta;
}

/** True when a client's design.md exists but isn't approved: the Designer's session ended early. */
export function designAwaitsApproval(store: ProjectStore, id: AskId, client: ClientId): boolean {
  const doc = askPaths(store.root, id).client(client).designDoc;
  if (!existsSync(doc)) return false;
  const header = /^---\n([\s\S]*?)\n---/.exec(readFileSync(doc, "utf8"))?.[1] ?? "";
  return /^approved:\s*false\s*$/m.test(header);
}
