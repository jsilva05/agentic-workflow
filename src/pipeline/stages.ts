import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { z } from "zod";
import {
  AGENTIC_DIR,
  DesignHeader,
  DevReportHeader,
  ImplementationDetailHeader,
  QaHeader,
  ReviewHeader,
  readVerdict,
  type QaKind,
  Reviewer,
  OVERVIEW_FILE,
  TRACK_STAGES,
  TechNoteHeader,
  JourneysHeader,
  CONTRACT_DIR,
  JOURNEYS_DIR,
  askPaths,
  type AskMeta,
  type ClientId,
  type ProjectConfig,
  type RoleId,
  Stage,
  type Iteration,
  type Track,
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
  /** Files the header names besides the primary deliverable, relative to the project root, e.g. mockups. */
  extraDeliverables?(header: z.infer<H>, ctx: PlanContext): string[];
  /** Commit message after the ask id. Default: "<stage> (<client>)". */
  label?(ctx: PlanContext): string;
}

export interface PlanContext {
  root: string;
  meta: AskMeta;
  config: ProjectConfig;
  client?: ClientId;
  /** The project's dashboard, when the orchestrator started one for this run. */
  dashboardUrl?: string;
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

/** The iteration the ask is on. */
export function currentIteration(meta: AskMeta): Iteration {
  return meta.iterations.at(-1)!;
}

/** True while the ask waits for the Architect: a new ask, or an iteration not planned yet. */
export function needsIntake(meta: AskMeta): boolean {
  const it = currentIteration(meta);
  return meta.track === null || (it.n > 1 && !it.restartFrom);
}

const stageIndex = (s: Stage) => Stage.options.indexOf(s);

/**
 * First client stage of `track` at or after `stage` (e.g. design on the change track → analysis).
 * Intake and journeys are per-ask stages, never a client's restart point; each iteration's
 * journeys run before any client gets past them anyway.
 */
function onTrack(track: Track, stage: Stage): Stage {
  return TRACK_STAGES[track].find((s) => s !== "intake" && s !== "journeys" && stageIndex(s) >= stageIndex(stage)) ?? "done";
}

/**
 * Where each client goes after an iteration's intake. A client restarts at the
 * Architect's stage, or from the start if none is given, but never later than
 * where it already is: a client mid-design still has to finish design. Rounds keep
 * counting, and the diff base is cleared so reviewers see only this iteration's change.
 */
export function planIteration(meta: AskMeta, header: TechNoteHeader): { clients: AskMeta["clients"]; restartFrom: Record<string, Stage> } {
  const first = onTrack(header.track, "design");
  const clients: AskMeta["clients"] = { ...meta.clients };
  const restartFrom: Record<string, Stage> = {};
  for (const c of header.clients) {
    const now = meta.clients[c];
    const asked = onTrack(header.track, header.restartFrom?.[c] ?? first);
    const stage = now && now.stage !== "intake" && stageIndex(now.stage) < stageIndex(asked) ? onTrack(header.track, now.stage) : asked;
    // The next developer round: a client already sent back to implementation hasn't run its pending round yet.
    const round = !now || now.round === 0 ? 0 : now.stage === "implementation" ? now.round : now.round + 1;
    clients[c] = { stage, round, blocked: false, ...(round > 0 && { firstRound: round }) };
    restartFrom[c] = stage;
  }
  return { clients, restartFrom };
}

/** Where the user reads a role's documents while it works: the dashboard's Documents tab, when it's running. */
const documentsNote = (ctx: PlanContext): string[] =>
  ctx.dashboardUrl
    ? [`The user reads your documents in the project's dashboard, already open in their browser: ${ctx.dashboardUrl.replace(/#.*$/, "")}#${ctx.meta.id} (Documents tab). Point them there, instead of pasting the document in the terminal.`]
    : [];

export const INTAKE: StageDef<typeof TechNoteHeader> = {
  stage: "intake",
  role: "architect",
  interactive: true,
  perClient: false,
  header: TechNoteHeader,
  plan(ctx) {
    const { abs, rel, exists } = relPaths(ctx);
    const it = currentIteration(ctx.meta);
    const clients = `Clients in this project: ${Object.keys(ctx.config.clients).join(", ")}.`;
    if (it.n === 1) {
      return {
        inputs: [OVERVIEW, ...(exists(abs.decisions) ? [rel(abs.decisions)] : [])],
        primary: { path: rel(abs.techNote), template: "tech-note.md" },
        extraOutputs: [rel(abs.decisions)],
        notes: [
          `Request from the user:`,
          it.request,
          ``,
          clients,
          `Also write ${rel(abs.decisions)}: the decisions made with the user, one bullet each.`,
          ...documentsNote(ctx),
        ],
        commitPaths: [rel(abs.dir), OVERVIEW],
      };
    }
    const where = Object.entries(ctx.meta.clients).map(([c, p]) => `${c}: ${p.stage}`);
    return {
      inputs: [rel(abs.techNote), rel(abs.decisions), OVERVIEW],
      primary: { path: rel(abs.techNote), template: "tech-note.md" },
      extraOutputs: [rel(abs.decisions)],
      notes: [
        `This ask is being reopened (iteration ${it.n}). The change the user wants:`,
        it.request,
        ``,
        `Update ${rel(abs.techNote)} in place so it describes the ask as it should be now, and add the new decisions to ${rel(abs.decisions)}.`,
        `Where each client stands: ${where.join(", ")}. ${clients}`,
        `In the header, set restartFrom for each client this change affects: the earliest of design, analysis or implementation that must be redone.`,
        ...documentsNote(ctx),
      ],
      commitPaths: [rel(abs.dir), OVERVIEW],
    };
  },
  verify(header, ctx) {
    const unknown = header.clients.filter((c) => !(c in ctx.config.clients));
    if (unknown.length) return `the tech note lists clients not in this project: ${unknown.join(", ")}`;
    const stray = Object.keys(header.restartFrom ?? {}).filter((c) => !header.clients.includes(c));
    return stray.length ? `restartFrom names clients the tech note doesn't list: ${stray.join(", ")}` : undefined;
  },
  apply(header, ctx) {
    const meta = { ...ctx.meta, title: header.title, track: header.track };
    const it = currentIteration(ctx.meta);
    if (it.n === 1) {
      const next = nextStage(meta, "intake");
      const clients = Object.fromEntries(header.clients.map((c) => [c, { stage: next, round: 0, blocked: false }]));
      // restartFrom names each client's first own stage (journeys are per ask).
      return { ...meta, clients, iterations: [{ ...it, restartFrom: Object.fromEntries(header.clients.map((c) => [c, onTrack(header.track, "design")])) }] };
    }
    const { clients, restartFrom } = planIteration(meta, header);
    return { ...meta, clients, iterations: [...meta.iterations.slice(0, -1), { ...it, restartFrom }] };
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
    const update = updateInPlace(ctx, c.designDoc);
    // A session that ended before the user approved left its design behind: carry on from it.
    const unapproved = update.inputs.length === 0 && existsSync(c.designDoc) && /^approved:\s*false\s*$/m.test(readFileSync(c.designDoc, "utf8").split(/^---$/m)[1] ?? "");
    return {
      inputs: [rel(abs.techNote), OVERVIEW, ...update.inputs, ...(unapproved ? [rel(c.designDoc)] : [])],
      primary: { path: rel(c.designDoc), template: "design.md" },
      extraOutputs: [],
      notes: [
        `Put mockups in ${rel(c.design)}/.`,
        `Existing ${ctx.client} code (for consistency): ${codePath(ctx)}/`,
        ...(ctx.dashboardUrl
          ? [`The user sees your mockups live in the project's dashboard, already open in their browser: ${ctx.dashboardUrl.replace(/#.*$/, "")}#${ctx.meta.id} (Designs tab, ${ctx.client}; your design document is in the Documents tab). Point them there, by mockup name, whenever you have something to show.`]
          : []),
        ...update.notes,
        ...(unapproved
          ? [
              `An earlier session with the user ended before they approved the design. Its design document is ${rel(c.designDoc)} (approved: false) and its mockups are in ${rel(c.design)}/. Don't start over: tell the user where the design stands and what was left open, then finish the review with them and set approved: true once they approve.`,
            ]
          : []),
      ],
      commitPaths: [rel(abs.dir)],
    };
  },
  verify(header, ctx) {
    const missing = DESIGN.extraDeliverables!(header, ctx).filter((p) => !existsSync(join(ctx.root, p)));
    return missing.length ? `design.md lists mockups that don't exist: ${missing.join(", ")}` : undefined;
  },
  extraDeliverables(header, ctx) {
    const { abs, rel } = relPaths(ctx);
    return header.mockups.map((m) => rel(join(abs.client(clientOf(ctx)).design, m)));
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
    const update = updateInPlace(ctx, c.implementationDetail);
    return {
      // QA's journeys.md: which journey checks each criterion, and its notes for the Developers (decisions the spec needed).
      inputs: [rel(abs.techNote), ...(exists(c.designDoc) ? [rel(c.designDoc)] : []), ...(exists(abs.journeysDoc) ? [rel(abs.journeysDoc)] : []), OVERVIEW, ...update.inputs],
      primary: { path: rel(c.implementationDetail), template: "implementation-detail.md" },
      extraOutputs: [],
      notes: [
        `The ${ctx.client} code is in ${codePath(ctx)}/. Explore it; do not change it.`,
        `The screen contracts in ${CONTRACT_DIR}/ and the journeys in ${JOURNEYS_DIR}/ are the spec every client shares: plan so this client's journeys pass (bun run --cwd ${JOURNEYS_DIR} test:${ctx.client}).`,
        ...update.notes,
      ],
      commitPaths: [rel(abs.dir)],
    };
  },
};

/**
 * On a later iteration a stage rewrites its own deliverable: it reads the current
 * version and updates it for the change, instead of starting over.
 */
/**
 * Once per ask, before any client is planned: QA turns the tech note and designs into the
 * shared screen contracts, journey tests and fixtures. Every client then builds against them.
 */
export const JOURNEYS: StageDef<typeof JourneysHeader> = {
  stage: "journeys",
  role: "qa-automation",
  interactive: false,
  perClient: false,
  header: JourneysHeader,
  plan(ctx) {
    const { abs, rel, exists } = relPaths(ctx);
    const it = currentIteration(ctx.meta);
    const clients = Object.keys(ctx.meta.clients);
    const designs = clients.map((c) => abs.client(c).designDoc).filter(exists).map(rel);
    return {
      inputs: [rel(abs.techNote), ...designs, OVERVIEW],
      primary: { path: rel(abs.journeysDoc), template: "journeys.md" },
      extraOutputs: [],
      notes: [
        `Write the shared spec for every client (${clients.join(", ")}) before any of them is built: screen contracts in ${CONTRACT_DIR}/, journey tests in ${JOURNEYS_DIR}/, fixtures in ${JOURNEYS_DIR}/fixtures/.`,
        `If ${JOURNEYS_DIR}/ doesn't exist yet, set it up from the reflex skill's references/sdk.md first.`,
        `The journeys are expected to fail until the clients implement them. Don't change any client's code.`,
        ...(it.n > 1 ? [`This ask was reopened (iteration ${it.n}) with this change: ${it.request}. Update the contracts and journeys in place for it; keep what still holds.`] : []),
      ],
      commitPaths: [rel(abs.dir), CONTRACT_DIR, JOURNEYS_DIR],
    };
  },
  verify(header, ctx) {
    const missing = [...header.contracts, ...header.journeys, ...header.fixtures].filter((p) => !existsSync(join(ctx.root, p)));
    return missing.length ? `journeys.md lists files that don't exist: ${missing.join(", ")}` : undefined;
  },
  apply(_, ctx) {
    const it = currentIteration(ctx.meta);
    const clients = Object.fromEntries(
      Object.entries(ctx.meta.clients).map(([c, p]) => [c, p.stage === "journeys" ? { ...p, stage: nextStage(ctx.meta, "journeys") } : p]),
    );
    return { ...ctx.meta, clients, iterations: [...ctx.meta.iterations.slice(0, -1), { ...it, journeysWritten: true }] };
  },
  extraDeliverables: (header) => [...header.contracts, ...header.journeys, ...header.fixtures],
  label: () => "journeys",
};

function updateInPlace(ctx: PlanContext, deliverable: string): { inputs: string[]; notes: string[] } {
  const it = currentIteration(ctx.meta);
  if (it.n === 1 || !existsSync(deliverable)) return { inputs: [], notes: [] };
  const path = relative(ctx.root, deliverable);
  return {
    inputs: [path],
    notes: [
      `This ask was reopened (iteration ${it.n}) with this change: ${it.request}`,
      `The tech note already describes the ask as it should be now. Update ${path} in place for the change; keep what still holds.`,
    ],
  };
}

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
    const firstRound = ctx.meta.clients[clientOf(ctx)]?.firstRound ?? 1;
    const it = currentIteration(ctx.meta);
    // Later rounds of an iteration also get the reports that sent the work back: findings, not anyone's reasoning.
    // A new iteration's first round starts from the updated spec, not the last iteration's findings.
    const previous =
      round > firstRound
        ? [
            ...[...Reviewer.options.map((r) => c.review(round - 1, r)), c.qa(round - 1, "automation"), c.qa(round - 1, "exploratory")].filter(
              (p) => exists(p) && readVerdict(readFileSync(p, "utf8")) !== "pass",
            ),
            // The orchestrator's journey runs that failed: the gate after the last round, or the parity run.
            ...[c.gateLog(round - 1), c.parityLog(round - 1)].filter((p) => exists(p) && /: FAILED/.test(readFileSync(p, "utf8").split("\n")[0] ?? "")),
          ].map(rel)
        : [];
    return {
      // The fix track has no implementation detail: the Developer works from the tech note.
      inputs: [...(exists(c.implementationDetail) ? [rel(c.implementationDetail)] : []), rel(abs.techNote), ...(exists(abs.journeysDoc) ? [rel(abs.journeysDoc)] : []), ...previous],
      primary: { path: rel(c.devReport(round)), template: "dev-report.md" },
      extraOutputs: [],
      notes: [
        `This is round ${round}. The ${ctx.client} code is in ${codePath(ctx)}/: make your changes there.`,
        `The journeys in ${JOURNEYS_DIR}/ and the contracts in ${CONTRACT_DIR}/ are the spec every client shares: make this client's journeys pass (bun run --cwd ${JOURNEYS_DIR} test:${ctx.client}) without changing them. The orchestrator runs them after your round.`,
        ...(it.n > 1 && round === firstRound
          ? [`The ask was reopened (iteration ${it.n}) with this change: ${it.request}. The code already implements the earlier version; change it to match the spec now.`]
          : []),
        ...(previous.length ? [`Fix every blocking finding in: ${previous.join(", ")}`] : []),
      ],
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
      clients: { ...ctx.meta.clients, [client]: { ...ctx.meta.clients[client]!, stage: nextStage(ctx.meta, "implementation"), round: devRound(ctx), blocked: false } },
    };
  },
  label: (ctx) => `implementation round ${devRound(ctx)} (${ctx.client})`,
};

/** Inputs every checker gets: the spec, never the Developer's report. */
function specInputs(ctx: PlanContext): string[] {
  const { abs, rel, exists } = relPaths(ctx);
  const c = abs.client(clientOf(ctx));
  return [rel(abs.techNote), ...[c.designDoc, c.implementationDetail].filter(exists).map(rel)];
}

/** A reviewer reads the spec and the diff, and judges the code on its own. */
export function reviewDef(reviewer: Reviewer): StageDef<typeof ReviewHeader> {
  return {
    stage: "review",
    role: reviewer,
    interactive: false,
    perClient: true,
    header: ReviewHeader,
    plan(ctx) {
      const { abs, rel } = relPaths(ctx);
      const c = abs.client(clientOf(ctx));
      const round = devRound(ctx);
      // Earlier rounds' reviews (both reviewers, this iteration): what the Developer was asked to fix.
      // Without them a fresh reviewer can reverse an earlier finding and send the work back and forth.
      const firstRound = ctx.meta.clients[clientOf(ctx)]?.firstRound ?? 1;
      const earlier: string[] = [];
      for (let r = firstRound; r < round; r++) for (const who of Reviewer.options) if (existsSync(c.review(r, who))) earlier.push(rel(c.review(r, who)));
      return {
        inputs: [...specInputs(ctx), rel(c.reviewDiff(round)), ...earlier],
        primary: { path: rel(c.review(round, reviewer)), template: "review.md" },
        extraOutputs: [],
        notes: [
          `Review round ${round} of the ${ctx.client} changes. The diff is in ${rel(c.reviewDiff(round))}; the code is in ${codePath(ctx)}/.`,
          `Set reviewer: ${reviewer} and round: ${round} in the header. Do not change any code.`,
          ...(earlier.length
            ? [`Earlier rounds' reviews: ${earlier.join(", ")}. Check that their blocking findings were fixed. If you think an earlier finding was wrong, say so in a finding that names it and says which rule or requirement wins, rather than quietly asking for the opposite.`]
            : []),
        ],
        commitPaths: [rel(abs.dir)],
      };
    },
    verify(h, ctx) {
      return h.round !== devRound(ctx) ? `the review says round ${h.round}, expected ${devRound(ctx)}` : h.reviewer !== reviewer ? `the review is signed ${h.reviewer}, expected ${reviewer}` : undefined;
    },
    apply: (_, ctx) => ctx.meta,
    label: (ctx) => `review round ${devRound(ctx)} by ${reviewer} (${ctx.client})`,
  };
}

/** QA tests the behaviour against the spec: automation writes regression tests, exploratory drives the app. */
export function qaDef(kind: QaKind): StageDef<typeof QaHeader> {
  return {
    stage: "qa",
    role: kind === "automation" ? "qa-automation" : "qa-exploratory",
    interactive: false,
    perClient: true,
    header: QaHeader,
    plan(ctx) {
      const { abs, rel } = relPaths(ctx);
      const c = abs.client(clientOf(ctx));
      const round = devRound(ctx);
      return {
        inputs: specInputs(ctx),
        primary: { path: rel(c.qa(round, kind)), template: "qa-report.md" },
        extraOutputs: [],
        notes: [
          `QA round ${round} for the ${ctx.client} client, code in ${codePath(ctx)}/.`,
          kind === "automation"
            ? `Add or update automated tests there for the acceptance criteria, run the whole suite, and report.`
            : `Walk the app through this client's CLI with the fixtures in ${JOURNEYS_DIR}/fixtures/. Put situations of your own as new fixture files in ${rel(join(c.dir, "qa", "fixtures"))}/, never in ${JOURNEYS_DIR}/: that folder belongs to the journeys, against the acceptance criteria and the design. Do not change any code.`,
          `Set kind: ${kind} and round: ${round} in the header.`,
        ],
        commitPaths: [rel(abs.dir), codePath(ctx)],
      };
    },
    verify(h, ctx) {
      return h.round !== devRound(ctx) ? `the QA report says round ${h.round}, expected ${devRound(ctx)}` : h.kind !== kind ? `the QA report is for ${h.kind}, expected ${kind}` : undefined;
    },
    apply: (_, ctx) => ctx.meta,
    label: (ctx) => `qa round ${devRound(ctx)} ${kind} (${ctx.client})`,
  };
}

/** Which reviewers run for this ask, given the project's settings. */
export function reviewersFor(meta: AskMeta, config: ProjectConfig): Reviewer[] {
  if (config.review.mode === "single") return ["reviewer"];
  const second = config.review.secondReviewer;
  return second === "always" || (second === "full-track" && meta.track === "full") ? ["reviewer-a", "reviewer-b"] : ["reviewer-a"];
}

/** QA per client: exploratory through the CLI, when the project turns it on. The journeys gate covers the rest. */
export function qaKindsFor(config: ProjectConfig): QaKind[] {
  return config.qa.exploratory ? ["exploratory"] : [];
}

/** Single-role stages. Review and QA run several roles and loop back, so the engine handles them (see loops.ts). */
export const STAGES: Partial<Record<Stage, StageDef>> = {
  intake: INTAKE,
  design: DESIGN,
  journeys: JOURNEYS,
  analysis: ANALYSIS,
  implementation: IMPLEMENTATION,
};
