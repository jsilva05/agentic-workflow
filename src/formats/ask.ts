import { join } from "node:path";
import { z } from "zod";
import { ClientId } from "./config.js";

export const AskId = z.string().regex(/^ASK-\d+$/);
export type AskId = z.infer<typeof AskId>;

/** How much of the pipeline an ask goes through. Picked by the Architect, overridable by the user. */
export const Track = z.enum(["full", "change", "fix"]);
export type Track = z.infer<typeof Track>;

/**
 * Stages in pipeline order. Not every track uses every stage.
 * - journeys: once per ask, QA writes the shared screen contracts and journey tests; every client waits for it.
 * - gate: the orchestrator runs this client's journeys after each Developer round.
 * - qa: exploratory QA through the CLI, when the project turns it on.
 * - parity: once every client is ready, the orchestrator runs the journeys on all of them.
 */
export const Stage = z.enum(["intake", "design", "journeys", "analysis", "implementation", "gate", "review", "qa", "parity", "done"]);
export type Stage = z.infer<typeof Stage>;

export const TRACK_STAGES: Record<Track, readonly Stage[]> = {
  full: ["intake", "design", "journeys", "analysis", "implementation", "gate", "review", "qa", "parity", "done"],
  change: ["intake", "journeys", "analysis", "implementation", "gate", "review", "qa", "parity", "done"],
  fix: ["intake", "journeys", "implementation", "gate", "review", "qa", "parity", "done"],
};

/** Where an app keeps its shared screen contracts and journey tests, relative to the project root. */
export const CONTRACT_DIR = "contract";
export const JOURNEYS_DIR = "journeys";

export const ClientProgress = z.object({
  stage: Stage,
  /** Current round of the loop the client is in (review or QA); 0 when not in a loop. */
  round: z.number().int().min(0),
  /** Set when a loop hit maxRounds or a stage failed: waiting on the user. */
  blocked: z.boolean(),
  /** Commit before the iteration's first implementation round; reviewers see the diff from here. */
  baseSha: z.string().regex(/^[0-9a-f]{7,40}$/).optional(),
  /**
   * First developer round of the current iteration. Rounds keep counting across
   * iterations, so maxRounds counts from here. Absent means 1.
   */
  firstRound: z.number().int().min(1).optional(),
});
export type ClientProgress = z.infer<typeof ClientProgress>;

/** Stages a client can restart from when an ask iterates: anything that changes the spec or the code. */
export const RestartStage = z.enum(["design", "analysis", "implementation"]);
export type RestartStage = z.infer<typeof RestartStage>;

export const Iteration = z.object({
  /** 1 for the original ask, 2+ for each `orchestrator iterate`. */
  n: z.number().int().min(1),
  request: z.string().min(1),
  /**
   * Where each client restarted, set once the Architect has planned the iteration.
   * Absent while the iteration still waits for its intake.
   */
  restartFrom: z.record(ClientId, Stage).optional(),
  /** Set when QA has written this iteration's contracts and journeys. No client gets past the journeys stage before that. */
  journeysWritten: z.boolean().optional(),
  createdAt: z.iso.datetime(),
});
export type Iteration = z.infer<typeof Iteration>;

/**
 * `asks/ASK-N/ask.json`: the current state of one ask. The full history is in events.jsonl;
 * this file is the snapshot the orchestrator resumes from.
 */
export const AskMeta = z.object({
  id: AskId,
  title: z.string().min(1),
  /** null until the Architect (or the user) picks a track at intake. */
  track: Track.nullable(),
  clients: z.record(ClientId, ClientProgress),
  iterations: z.array(Iteration).min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AskMeta = z.infer<typeof AskMeta>;

export const ASKS_DIR = "asks";

export const Reviewer = z.enum(["reviewer", "reviewer-a", "reviewer-b"]);
export type Reviewer = z.infer<typeof Reviewer>;
export const QaKind = z.enum(["automation", "exploratory"]);
export type QaKind = z.infer<typeof QaKind>;

/**
 * Where every deliverable lives. Roles only ever read and write these paths,
 * which is what keeps each one on a clean slate.
 */
export function askPaths(projectRoot: string, id: AskId) {
  const dir = join(projectRoot, ASKS_DIR, id);
  return {
    dir,
    meta: join(dir, "ask.json"),
    events: join(dir, "events.jsonl"),
    decisions: join(dir, "decisions.md"),
    techNote: join(dir, "tech-note.md"),
    /** QA's summary of the contracts, journeys and fixtures it wrote for this ask. */
    journeysDoc: join(dir, "journeys.md"),
    client(client: ClientId) {
      const c = join(dir, client);
      return {
        dir: c,
        design: join(c, "design"),
        designDoc: join(c, "design", "design.md"),
        devReport: (round: number) => join(c, "dev", `round-${round}.md`),
        implementationDetail: join(c, "implementation-detail.md"),
        review: (round: number, reviewer: Reviewer) => join(c, "reviews", `round-${round}-${reviewer}.md`),
        reviewDiff: (round: number) => join(c, "reviews", `round-${round}.diff`),
        qa: (round: number, kind: QaKind) => join(c, "qa", `round-${round}-${kind}.md`),
        /** The orchestrator's run of this client's journeys after a Developer round. */
        gateLog: (round: number) => join(c, "journeys", `gate-round-${round}.txt`),
        /** This client's journeys in the parity run. */
        parityLog: (round: number) => join(c, "journeys", `parity-round-${round}.txt`),
      };
    },
  };
}

/** Next free ask id given the ones that already exist. */
export function nextAskId(existing: readonly string[]): AskId {
  const max = existing
    .map((id) => /^ASK-(\d+)$/.exec(id)?.[1])
    .filter((n): n is string => n !== undefined)
    .reduce((m, n) => Math.max(m, Number(n)), 0);
  return `ASK-${max + 1}`;
}
