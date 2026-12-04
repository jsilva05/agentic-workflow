import { relative } from "node:path";
import {
  askPaths,
  readVerdict,
  type AgenticEvent,
  type AskId,
  type AskMeta,
  type ClientId,
  type RoleId,
  type Stage,
  type Usage,
} from "../formats/index.js";
import { askCommits, type Commit } from "../git.js";
import type { ProjectStore } from "../store.js";

/**
 * What the dashboard shows, built from an ask's files only: ask.json, events.jsonl,
 * its deliverables and git. Nothing here writes; the page polls these views.
 */

export type AskStatus = "running" | "blocked" | "waiting" | "done";

export interface AskSummary {
  id: AskId;
  title: string;
  track: AskMeta["track"];
  iteration: number;
  status: AskStatus;
  clients: { id: ClientId; stage: Stage; blocked: boolean }[];
  costUsd: number;
  updatedAt: string;
}

/** One role run: a stage.started and what ended it. */
export interface StageRun {
  stage: Stage;
  role: RoleId;
  client?: ClientId;
  model: string;
  iteration: number;
  /** Developer, review and QA rounds, read from the deliverable's name. */
  round?: number;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  /** "open" has no end yet: still running, or the orchestrator was stopped. */
  status: "open" | "done" | "failed";
  error?: string;
  usage?: Usage;
  deliverables: string[];
  allowedTools?: string[];
  commit?: Commit;
}

export interface LoopRound {
  client: ClientId;
  loop: "review" | "qa" | "gate" | "parity";
  round: number;
  iteration: number;
  verdict: "pass" | "changes_requested";
  blockingFindings: number;
  at: string;
  /** The role reports of a review or QA round; for the journeys gate and parity, the orchestrator's log. */
  reports: { role: RoleId | "orchestrator"; path: string; verdict: string }[];
}

export interface UsageTotals {
  costUsd: number;
  tokens: number;
  runs: number;
}

export interface AskView {
  summary: AskSummary;
  iterations: AskMeta["iterations"];
  runs: StageRun[];
  rounds: LoopRound[];
  /** Every event, with the iteration it belongs to. */
  timeline: (AgenticEvent & { iteration: number })[];
  usage: {
    total: UsageTotals;
    byStage: ({ stage: Stage } & UsageTotals)[];
    byRole: ({ role: RoleId } & UsageTotals)[];
    byIteration: ({ iteration: number } & UsageTotals)[];
  };
  /** Files in the ask's folder, relative to it (ask.json and events.jsonl left out). */
  files: string[];
  commits: Commit[];
}

const tokensOf = (u?: Usage) => (u ? u.inputTokens + u.outputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0) : 0);

export function askStatus(meta: AskMeta, events: AgenticEvent[]): AskStatus {
  const clients = Object.values(meta.clients);
  if (clients.length > 0 && clients.every((c) => c.stage === "done")) return "done";
  if (clients.some((c) => c.blocked)) return "blocked";
  return pairRuns(events).some((r) => r.status === "open") ? "running" : "waiting";
}

export function summarise(meta: AskMeta, events: AgenticEvent[]): AskSummary {
  return {
    id: meta.id,
    title: meta.title,
    track: meta.track,
    iteration: meta.iterations.at(-1)!.n,
    status: askStatus(meta, events),
    clients: Object.entries(meta.clients).map(([id, p]) => ({ id, stage: p.stage, blocked: p.blocked })),
    costUsd: events.reduce((sum, e) => sum + (e.type === "stage.completed" ? (e.usage?.costUsd ?? 0) : 0), 0),
    updatedAt: meta.updatedAt,
  };
}

/** Tag every event with its iteration: ask.iterated starts the next one. */
export function withIterations(events: AgenticEvent[]): (AgenticEvent & { iteration: number })[] {
  let n = 1;
  return events.map((e) => {
    if (e.type === "ask.iterated") n = e.iteration;
    return { ...e, iteration: n };
  });
}

/** Pair each stage.started with the stage.completed or stage.failed that ends it. */
export function pairRuns(events: AgenticEvent[]): StageRun[] {
  const runs: StageRun[] = [];
  const open = new Map<string, StageRun>();
  const key = (e: { stage: Stage; role: RoleId; client?: ClientId }) => `${e.stage}/${e.role}/${e.client ?? ""}`;
  for (const e of withIterations(events)) {
    if (e.type === "stage.started") {
      const run: StageRun = {
        stage: e.stage,
        role: e.role,
        ...(e.client && { client: e.client }),
        model: e.model,
        iteration: e.iteration,
        startedAt: e.ts,
        status: "open",
        deliverables: [],
        ...(e.allowedTools && { allowedTools: e.allowedTools }),
      };
      open.set(key(e), run);
      runs.push(run);
    } else if (e.type === "stage.completed" || e.type === "stage.failed") {
      const run = open.get(key(e));
      if (!run) continue;
      open.delete(key(e));
      run.endedAt = e.ts;
      run.durationMs = Date.parse(e.ts) - Date.parse(run.startedAt);
      if (e.type === "stage.failed") {
        run.status = "failed";
        run.error = e.error;
      } else {
        run.status = "done";
        run.durationMs = e.durationMs;
        run.deliverables = e.deliverables;
        if (e.usage) run.usage = e.usage;
        const round = e.deliverables.map((d) => /round-(\d+)/.exec(d)?.[1]).find(Boolean);
        if (round) run.round = Number(round);
      }
    }
  }
  return runs;
}

function totals<K extends string | number>(runs: StageRun[], keyOf: (r: StageRun) => K): Map<K, UsageTotals> {
  const map = new Map<K, UsageTotals>();
  for (const r of runs) {
    if (!r.usage) continue;
    const t = map.get(keyOf(r)) ?? { costUsd: 0, tokens: 0, runs: 0 };
    map.set(keyOf(r), { costUsd: t.costUsd + (r.usage.costUsd ?? 0), tokens: t.tokens + tokensOf(r.usage), runs: t.runs + 1 });
  }
  return map;
}

/** A commit belongs to the run it closely follows: the orchestrator commits right after each stage. */
function attachCommits(runs: StageRun[], commits: Commit[]) {
  for (const r of runs) {
    if (!r.endedAt || r.status !== "done") continue;
    const end = Date.parse(r.endedAt);
    const near = commits
      .map((c) => ({ c, gap: Date.parse(c.date) - end }))
      .filter(({ gap }) => gap >= -1000 && gap <= 60_000)
      .sort((a, b) => a.gap - b.gap)[0];
    if (near) r.commit = near.c;
  }
}

export function askView(store: ProjectStore, id: AskId): AskView {
  const meta = store.loadAsk(id);
  const events = store.loadEvents(id);
  const runs = pairRuns(events);
  const timeline = withIterations(events);
  const commits = askCommits(store.root, id, relative(store.root, askPaths(store.root, id).dir));
  attachCommits(runs, commits);

  const verdictOf = (path: string) => {
    try {
      return readVerdict(store.readAskFile(id, path).toString("utf8")) ?? "unreadable";
    } catch {
      return "missing";
    }
  };
  const rounds: LoopRound[] = timeline.flatMap((e) =>
    e.type === "loop.round"
      ? [
          {
            client: e.client,
            loop: e.loop,
            round: e.round,
            iteration: e.iteration,
            verdict: e.verdict,
            blockingFindings: e.blockingFindings,
            at: e.ts,
            reports:
              e.loop === "gate" || e.loop === "parity"
                ? [{ role: "orchestrator" as const, path: `${e.client}/journeys/${e.loop}-round-${e.round}.txt`, verdict: e.verdict === "pass" ? "pass" : "fail" }]
                : runs
                    .filter((r) => r.client === e.client && r.stage === e.loop && r.round === e.round && r.status === "done")
                    .flatMap((r) => r.deliverables.map((path) => ({ role: r.role, path, verdict: verdictOf(path) }))),
          },
        ]
      : [],
  );

  const all = totals(runs, () => "all").get("all") ?? { costUsd: 0, tokens: 0, runs: 0 };
  return {
    summary: summarise(meta, events),
    iterations: meta.iterations,
    runs,
    rounds,
    timeline,
    usage: {
      total: all,
      byStage: [...totals(runs, (r) => r.stage)].map(([stage, t]) => ({ stage, ...t })),
      byRole: [...totals(runs, (r) => r.role)].map(([role, t]) => ({ role, ...t })),
      byIteration: [...totals(runs, (r) => r.iteration)].map(([iteration, t]) => ({ iteration, ...t })),
    },
    files: store.listAskFiles(id).filter((f) => f !== "ask.json" && f !== "events.jsonl"),
    commits,
  };
}

export function projectView(store: ProjectStore) {
  const config = store.loadConfig();
  return {
    name: config.name,
    /** Which project this dashboard serves: `orchestrator new/run/iterate` reuse a dashboard only for their own project. */
    root: store.root,
    clients: Object.keys(config.clients),
    asks: store
      .listAskIds()
      .map((id) => summarise(store.loadAsk(id), store.loadEvents(id)))
      .reverse(),
  };
}
