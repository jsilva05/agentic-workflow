import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DevReportHeader,
  askPaths,
  parseDeliverable,
  readVerdict,
  type AskMeta,
  type ClientId,
  type ProjectConfig,
  type Reviewer,
} from "../formats/index.js";
import { diffSince } from "../git.js";
import type { RoleRunner } from "../runner/types.js";
import type { ProjectStore } from "../store.js";
import { runStage, type EngineOptions } from "./engine.js";
import { devRound, nextStage, qaDef, qaKindsFor, reviewDef, reviewersFor, type StageDef } from "./stages.js";

export interface CheckRoundResult {
  meta: AskMeta;
  /** Set when the client can't go on: why. */
  stop?: string;
}

/**
 * One round of review or QA for one client: every checker runs on a clean
 * slate, then the verdicts decide. All pass → next stage. Any blocking
 * finding → back to the Developer for another round, unless the project's
 * maxRounds is reached, which escalates to the user.
 */
export async function runCheckRound(
  store: ProjectStore,
  runner: RoleRunner,
  config: ProjectConfig,
  meta: AskMeta,
  client: ClientId,
  loop: "review" | "qa",
  opts: EngineOptions,
): Promise<CheckRoundResult> {
  const round = devRound({ root: store.root, meta, config, client });
  const paths = askPaths(store.root, meta.id).client(client);

  if (loop === "review") writeReviewDiff(store.root, meta, config, client, round);

  const reviewers = loop === "review" ? reviewersThisRound(store.root, meta, config, client, round) : [];
  const defs: StageDef[] = loop === "review" ? reviewers.map(reviewDef) : qaKindsFor(config).map(qaDef);
  const reports = loop === "review" ? reviewers.map((r) => paths.review(round, r)) : qaKindsFor(config).map((k) => paths.qa(round, k));

  // No checker configured (QA when exploratory QA is off): the client moves on without a round.
  if (defs.length === 0) {
    const progress = meta.clients[client]!;
    return { meta: store.saveAsk({ ...meta, clients: { ...meta.clients, [client]: { ...progress, stage: nextStage(meta, loop) } } }) };
  }

  for (const def of defs) {
    const r = await runStage(store, runner, config, meta, def, client, opts);
    meta = r.meta;
    if (!r.ok) return { meta, stop: `blocked at ${loop}: ${r.error}` };
  }

  const blocking = reports.reduce((sum, p) => sum + blockingCount(p), 0);
  const passed = reports.every((p) => readVerdict(readFileSync(p, "utf8")) === "pass");
  store.appendEvent(meta.id, {
    type: "loop.round",
    loop,
    client,
    round,
    verdict: passed ? "pass" : "changes_requested",
    blockingFindings: blocking,
  });

  const progress = meta.clients[client]!;
  if (passed) {
    meta = store.saveAsk({ ...meta, clients: { ...meta.clients, [client]: { ...progress, stage: nextStage(meta, loop) } } });
    return { meta };
  }

  // Rounds keep counting across iterations; the limit applies per iteration.
  const rounds = round - (progress.firstRound ?? 1) + 1;
  const escalate = rounds >= config.loops.maxRounds;
  if (escalate) store.appendEvent(meta.id, { type: "loop.escalated", loop, client, rounds });
  meta = store.saveAsk({
    ...meta,
    clients: { ...meta.clients, [client]: { ...progress, stage: "implementation", round: round + 1, blocked: escalate } },
  });
  return escalate
    ? { meta, stop: `blocked: ${loop} still has ${blocking} blocking finding(s) after ${rounds} round(s). Read the reports, then "orchestrator run ${meta.id}" for one more round.` }
    : { meta };
}

/**
 * What the reviewers see of the Developer's work: the diff since before
 * round 1, or (outside git) the list of changed files from the dev report's
 * header. Never the report's body.
 */
function writeReviewDiff(root: string, meta: AskMeta, config: ProjectConfig, client: ClientId, round: number) {
  const paths = askPaths(root, meta.id).client(client);
  const codePath = config.clients[client]!.path;
  const base = meta.clients[client]?.baseSha;
  let text = base ? diffSince(root, base, codePath) : undefined;
  if (text === undefined || text.trim() === "") {
    let files: string[] = [];
    try {
      files = parseDeliverable(readFileSync(paths.devReport(round), "utf8"), DevReportHeader).header.filesChanged;
    } catch {
      /* no readable report: the reviewers will read the code */
    }
    text = `# No git diff available. Files the Developer reports as changed:\n${files.map((f) => `# ${f}`).join("\n") || "# (none listed)"}\n`;
  }
  mkdirSync(dirname(paths.reviewDiff(round)), { recursive: true });
  writeFileSync(paths.reviewDiff(round), text);
}

/**
 * Who reviews this round. When the last round's review sent the work back, only the reviewers who
 * blocked look again: the others' passing reviews stand, and the journeys gate still runs every
 * round. When the work came back for another reason (QA, the gate, parity), every reviewer passed
 * last round and none has seen the new changes, so all of them review.
 */
export function reviewersThisRound(root: string, meta: AskMeta, config: ProjectConfig, client: ClientId, round: number): Reviewer[] {
  const all = reviewersFor(meta, config);
  if (round <= (meta.clients[client]?.firstRound ?? 1)) return all;
  const paths = askPaths(root, meta.id).client(client);
  const last = all.map((r) => ({ r, path: paths.review(round - 1, r) }));
  if (last.some(({ path }) => !existsSync(path))) return all;
  const blocked = last.filter(({ path }) => readVerdict(readFileSync(path, "utf8")) !== "pass").map(({ r }) => r);
  return blocked.length ? blocked : all;
}

function blockingCount(path: string): number {
  if (!existsSync(path)) return 0;
  const m = /^blocking:\s*(\d+)/m.exec(readFileSync(path, "utf8"));
  return m ? Number(m[1]) : 0;
}
