import { z } from "zod";
import { AskId, Stage, Track } from "./ask.js";
import { ClientId } from "./config.js";
import { Effort, Model, RoleId } from "./roles.js";

/**
 * One line of `asks/ASK-N/events.jsonl`. Append-only: the orchestrator never rewrites it.
 * The dashboard rebuilds the whole history of an ask from these events.
 */
const base = {
  ts: z.iso.datetime(),
  askId: AskId,
};

/** Optional per-stage usage, from `claude -p --output-format json`. */
const Usage = z.object({
  /** Uncached input. Most of a role's input is cache reads and writes, counted apart. */
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0).optional(),
  cacheWriteTokens: z.number().int().min(0).optional(),
  /** Claude Code's own estimate; on a subscription this is not what you pay. */
  costUsd: z.number().min(0).optional(),
});
export type Usage = z.infer<typeof Usage>;

/** Rounds that can send a client back to the Developer: reviews, QA, the journeys gate and the parity run. */
const Loop = z.enum(["review", "qa", "gate", "parity"]);

export const AgenticEvent = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("ask.created"), title: z.string(), request: z.string() }),
  /** `orchestrator iterate`: the ask reopens with a change, and waits for the Architect. */
  z.object({ ...base, type: z.literal("ask.iterated"), iteration: z.number().int().min(2), request: z.string() }),
  /** The Architect has planned an iteration: where each client restarts. */
  z.object({ ...base, type: z.literal("iteration.planned"), iteration: z.number().int().min(2), restartFrom: z.record(ClientId, Stage) }),
  z.object({ ...base, type: z.literal("track.set"), track: Track, by: z.enum(["architect", "user"]) }),
  z.object({
    ...base,
    type: z.literal("stage.started"),
    stage: Stage,
    role: RoleId,
    model: Model,
    /** Claude Code's effort level for the run, when one was set. */
    effort: Effort.optional(),
    client: ClientId.optional(),
    /** Commands the role could run without approval, so a refused command can be explained later. */
    allowedTools: z.array(z.string()).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("stage.completed"),
    stage: Stage,
    role: RoleId,
    client: ClientId.optional(),
    /** Deliverable paths written, relative to the ask folder. */
    deliverables: z.array(z.string()),
    durationMs: z.number().int().min(0),
    usage: Usage.optional(),
  }),
  z.object({ ...base, type: z.literal("stage.failed"), stage: Stage, role: RoleId, client: ClientId.optional(), error: z.string() }),
  z.object({
    ...base,
    type: z.literal("loop.round"),
    loop: Loop,
    client: ClientId,
    round: z.number().int().min(1),
    verdict: z.enum(["pass", "changes_requested"]),
    blockingFindings: z.number().int().min(0),
  }),
  z.object({ ...base, type: z.literal("loop.escalated"), loop: Loop, client: ClientId, rounds: z.number().int().min(1) }),
  z.object({ ...base, type: z.literal("decision.recorded"), summary: z.string(), role: RoleId }),
  /** No longer written (it always landed after its own commit); kept so older histories still parse. Read commits from git. */
  z.object({ ...base, type: z.literal("commit.created"), sha: z.string().regex(/^[0-9a-f]{7,40}$/), message: z.string() }),
  z.object({ ...base, type: z.literal("ask.completed") }),
]);
export type AgenticEvent = z.infer<typeof AgenticEvent>;
export type EventType = AgenticEvent["type"];

/** Parse an events.jsonl file. Reports the line number of the first bad line. */
export function parseEventsJsonl(text: string): AgenticEvent[] {
  return text
    .split("\n")
    .map((line, i) => ({ line: line.trim(), n: i + 1 }))
    .filter(({ line }) => line.length > 0)
    .map(({ line, n }) => {
      const result = AgenticEvent.safeParse(JSON.parse(line));
      if (!result.success) {
        throw new Error(`events.jsonl line ${n}: ${z.prettifyError(result.error)}`);
      }
      return result.data;
    });
}

export function serializeEvent(event: AgenticEvent): string {
  return JSON.stringify(AgenticEvent.parse(event)) + "\n";
}
