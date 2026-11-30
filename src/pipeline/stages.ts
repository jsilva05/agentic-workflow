import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import type { z } from "zod";
import {
  AGENTIC_DIR,
  DesignHeader,
  DevReportHeader,
  ImplementationDetailHeader,
  OVERVIEW_FILE,
  TRACK_STAGES,
  TechNoteHeader,
  askPaths,
  type AskMeta,
  type ClientId,
  type ProjectConfig,
  type RoleId,
  type Stage,
} from "../formats/index.js";

/** What a stage needs to run once, for one ask (and one client, for client stages). Paths are relative to the project root. */
export interface StagePlan {
  /** Files the role must read. The only knowledge passed on from earlier stages. */
  inputs: string[];
  /** The deliverable the orchestrator validates and acts on. */
  primary: { path: string; template: string };
  /** Other files the role writes (not validated). */
  extraOutputs: string[];
  /** Extra lines for the task message. */
  notes: string[];
  /** What to commit when the stage succeeds. */
  commitPaths: string[];
}

export interface StageDef<H extends z.ZodType = z.ZodType> {
  stage: Stage;
  role: RoleId;
  interactive: boolean;
  /** Client stages run once per client; intake runs once per ask. */
  perClient: boolean;
  header: H;
  plan(ctx: PlanContext): StagePlan;
  /** Extra checks on a valid header; return an error to block the stage. */
  verify?(header: z.infer<H>, ctx: PlanContext): string | undefined;
  /** How the ask changes when the stage succeeds. Default: the client moves to the track's next stage. */
  apply?(header: z.infer<H>, ctx: PlanContext): AskMeta;
}

export interface PlanContext {
  root: string;
  meta: AskMeta;
  config: ProjectConfig;
  client?: ClientId;
}

const OVERVIEW = join(AGENTIC_DIR, OVERVIEW_FILE);

/** Paths for an ask relative to the project root, and whether a file exists yet. */
function relPaths(ctx: PlanContext) {
  const abs = askPaths(ctx.root, ctx.meta.id);
  const rel = (p: string) => relative(ctx.root, p);
  const exists = (p: string) => existsSync(p);
  return { abs, rel, exists };
}

function clientOf(ctx: PlanContext): ClientId {
  if (!ctx.client) throw new Error("client stage planned without a client");
  return ctx.client;
}

function codePath(ctx: PlanContext): string {
  return ctx.config.clients[clientOf(ctx)]!.path;
}

/** The client's current round: implementation always runs in round 1 or later. */
export function devRound(ctx: PlanContext): number {
  return Math.max(1, ctx.meta.clients[clientOf(ctx)]?.round ?? 0);
}

/** Next stage for a client under the ask's track. */
export function nextStage(meta: AskMeta, stage: Stage): Stage {
  const stages = TRACK_STAGES[meta.track ?? "full"];
  return stages[stages.indexOf(stage) + 1] ?? "done";
}

export const INTAKE: StageDef<typeof TechNoteHeader> = {
  stage: "intake",
  role: "architect",
  interactive: true,
  perClient: false,
  header: TechNoteHeader,
  plan(ctx) {
    const { abs, rel, exists } = relPaths(ctx);
    return {
      inputs: [OVERVIEW, ...(exists(abs.decisions) ? [rel(abs.decisions)] : [])],
      primary: { path: rel(abs.techNote), template: "tech-note.md" },
      extraOutputs: [rel(abs.decisions)],
      notes: [
        `Request from the user:`,
        ctx.meta.iterations.at(-1)!.request,
        ``,
        `Clients in this project: ${Object.keys(ctx.config.clients).join(", ")}.`,
        `Also write ${rel(abs.decisions)}: the decisions made with the user, one bullet each.`,
      ],
      commitPaths: [rel(abs.dir), OVERVIEW],
    };
  },
  verify(header, ctx) {
    const unknown = header.clients.filter((c) => !(c in ctx.config.clients));
    return unknown.length ? `the tech note lists clients not in this project: ${unknown.join(", ")}` : undefined;
  },
  apply(header, ctx) {
    const meta = { ...ctx.meta, title: header.title, track: header.track };
    const next = nextStage(meta, "intake");
    return { ...meta, clients: Object.fromEntries(header.clients.map((c) => [c, { stage: next, round: 0, blocked: false }])) };
  },
};

export const DESIGN: StageDef<typeof DesignHeader> = {
  stage: "design",
  role: "designer",
  interactive: true,
  perClient: true,
  header: DesignHeader,
  plan(ctx) {
    const { abs, rel } = relPaths(ctx);
    const c = abs.client(clientOf(ctx));
    return {
      inputs: [rel(abs.techNote), OVERVIEW],
      primary: { path: rel(c.designDoc), template: "design.md" },
      extraOutputs: [],
      notes: [`Put mockups in ${rel(c.design)}/.`, `Existing ${ctx.client} code (for consistency): ${codePath(ctx)}/`],
      commitPaths: [rel(abs.dir)],
    };
  },
};

export const ANALYSIS: StageDef<typeof ImplementationDetailHeader> = {
  stage: "analysis",
  role: "analyst",
  interactive: false,
  perClient: true,
  header: ImplementationDetailHeader,
  plan(ctx) {
    const { abs, rel, exists } = relPaths(ctx);
    const c = abs.client(clientOf(ctx));
    return {
      inputs: [rel(abs.techNote), ...(exists(c.designDoc) ? [rel(c.designDoc)] : []), OVERVIEW],
      primary: { path: rel(c.implementationDetail), template: "implementation-detail.md" },
      extraOutputs: [],
      notes: [`The ${ctx.client} code is in ${codePath(ctx)}/. Explore it; do not change it.`],
      commitPaths: [rel(abs.dir)],
    };
  },
};

export const IMPLEMENTATION: StageDef<typeof DevReportHeader> = {
  stage: "implementation",
  role: "developer",
  interactive: false,
  perClient: true,
  header: DevReportHeader,
  plan(ctx) {
    const { abs, rel, exists } = relPaths(ctx);
    const c = abs.client(clientOf(ctx));
    const round = devRound(ctx);
    return {
      // The fix track has no implementation detail: the Developer works from the tech note.
      inputs: [...(exists(c.implementationDetail) ? [rel(c.implementationDetail)] : []), rel(abs.techNote)],
      primary: { path: rel(c.devReport(round)), template: "dev-report.md" },
      extraOutputs: [],
      notes: [`This is round ${round}. The ${ctx.client} code is in ${codePath(ctx)}/: make your changes there.`],
      commitPaths: [rel(abs.dir), codePath(ctx)],
    };
  },
  verify(header, ctx) {
    if (header.round !== devRound(ctx)) return `the report says round ${header.round}, expected ${devRound(ctx)}`;
    if (header.status === "blocked") return `the Developer is blocked: ${header.blockers.join("; ") || "no reason given"}`;
    return undefined;
  },
  apply(_, ctx) {
    const client = clientOf(ctx);
    return {
      ...ctx.meta,
      clients: { ...ctx.meta.clients, [client]: { stage: nextStage(ctx.meta, "implementation"), round: devRound(ctx), blocked: false } },
    };
  },
};

/** Stages the engine can run so far. Review and QA arrive with the loops. */
export const STAGES: Partial<Record<Stage, StageDef>> = {
  intake: INTAKE,
  design: DESIGN,
  analysis: ANALYSIS,
  implementation: IMPLEMENTATION,
};
