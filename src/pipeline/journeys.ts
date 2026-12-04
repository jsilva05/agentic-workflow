import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { JOURNEYS_DIR, askPaths, type AskMeta, type ClientId, type ProjectConfig } from "../formats/index.js";
import type { ProjectStore } from "../store.js";
import { currentIteration, nextStage } from "./stages.js";

/** Runs one client's journeys. Swappable so the pipeline can be tested without building apps. */
export interface JourneyRunner {
  run(root: string, client: ClientId): { passed: boolean; output: string };
}

/** The real one: `bun run --cwd journeys test:<client>`, the same script a Developer runs. */
export class BunJourneyRunner implements JourneyRunner {
  constructor(private readonly timeoutMs = 15 * 60 * 1000) {}

  run(root: string, client: ClientId) {
    if (!existsSync(join(root, JOURNEYS_DIR, "package.json"))) {
      return { passed: false, output: `No ${JOURNEYS_DIR}/package.json in the project: the journeys stage sets it up.` };
    }
    const r = spawnSync("bun", ["run", "--cwd", JOURNEYS_DIR, `test:${client}`], { cwd: root, encoding: "utf8", timeout: this.timeoutMs, maxBuffer: 64 * 1024 * 1024 });
    if (r.error) return { passed: false, output: `Couldn't run the journeys: ${r.error.message}` };
    return { passed: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  }
}

/** Always passes: for tests and `--runner stub`. */
export class PassingJourneyRunner implements JourneyRunner {
  readonly calls: ClientId[] = [];
  run(_root: string, client: ClientId) {
    this.calls.push(client);
    return { passed: true, output: "stub: all journeys passed" };
  }
}

/** The log a Developer reads when the gate or parity sends work back: verdict first, then the runner's output. */
function writeLog(path: string, client: ClientId, what: string, r: { passed: boolean; output: string }) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `# ${what} on ${client}: ${r.passed ? "passed" : "FAILED"}\n\n${r.output.slice(-40_000)}\n`);
}

/** Developer rounds in the current iteration; maxRounds applies to these, gate and parity included. */
function roundsThisIteration(meta: AskMeta, client: ClientId, round: number): number {
  return round - (meta.clients[client]?.firstRound ?? 1) + 1;
}

/** Back to the Developer for the next round, or blocked for the user when the iteration is out of rounds. */
function sendBack(store: ProjectStore, config: ProjectConfig, meta: AskMeta, client: ClientId, loop: "gate" | "parity", round: number): { meta: AskMeta; stop?: string } {
  const rounds = roundsThisIteration(meta, client, round);
  const escalate = rounds >= config.loops.maxRounds;
  if (escalate) store.appendEvent(meta.id, { type: "loop.escalated", loop, client, rounds });
  const progress = meta.clients[client]!;
  meta = store.saveAsk({ ...meta, clients: { ...meta.clients, [client]: { ...progress, stage: "implementation", round: round + 1, blocked: escalate } } });
  return {
    meta,
    ...(escalate && { stop: `blocked: the journeys still fail on ${client} after ${rounds} round(s). Read ${loop === "gate" ? "the gate" : "the parity"} log, then "orchestrator run ${meta.id}" for one more round.` }),
  };
}

/**
 * The journeys gate: after each Developer round, the orchestrator runs this client's journeys itself.
 * Pass → review. Fail → the output goes back to the Developer, before any reviewer is paid for.
 */
export function runGate(store: ProjectStore, config: ProjectConfig, meta: AskMeta, client: ClientId, journeys: JourneyRunner): { meta: AskMeta; stop?: string } {
  const round = Math.max(1, meta.clients[client]!.round);
  const r = journeys.run(store.root, client);
  writeLog(askPaths(store.root, meta.id).client(client).gateLog(round), client, "Journeys gate", r);
  store.appendEvent(meta.id, { type: "loop.round", loop: "gate", client, round, verdict: r.passed ? "pass" : "changes_requested", blockingFindings: r.passed ? 0 : 1 });
  if (r.passed) {
    return { meta: store.saveAsk({ ...meta, clients: { ...meta.clients, [client]: { ...meta.clients[client]!, stage: nextStage(meta, "gate") } } }) };
  }
  return sendBack(store, config, meta, client, "gate", round);
}

/**
 * Parity: once every client is ready, the same journeys run on all of them. A client that fails goes
 * back to its Developer; the others wait at parity until it's back, then everyone runs again.
 */
export function runParity(store: ProjectStore, config: ProjectConfig, meta: AskMeta, journeys: JourneyRunner): { meta: AskMeta; stopped: Record<string, string> } {
  const stopped: Record<string, string> = {};
  const failed: ClientId[] = [];
  for (const client of Object.keys(meta.clients).filter((c) => meta.clients[c]!.stage === "parity")) {
    const round = Math.max(1, meta.clients[client]!.round);
    const r = journeys.run(store.root, client);
    writeLog(askPaths(store.root, meta.id).client(client).parityLog(round), client, "Parity run", r);
    store.appendEvent(meta.id, { type: "loop.round", loop: "parity", client, round, verdict: r.passed ? "pass" : "changes_requested", blockingFindings: r.passed ? 0 : 1 });
    if (!r.passed) failed.push(client);
  }
  if (failed.length === 0) {
    const clients = Object.fromEntries(Object.entries(meta.clients).map(([c, p]) => [c, p.stage === "parity" ? { ...p, stage: "done" as const } : p]));
    return { meta: store.saveAsk({ ...meta, clients }), stopped };
  }
  for (const client of failed) {
    const r = sendBack(store, config, meta, client, "parity", Math.max(1, meta.clients[client]!.round));
    meta = r.meta;
    if (r.stop) stopped[client] = r.stop;
  }
  return { meta, stopped };
}

/** True once QA has written this iteration's contracts and journeys. */
export function journeysWritten(meta: AskMeta): boolean {
  return currentIteration(meta).journeysWritten === true;
}
