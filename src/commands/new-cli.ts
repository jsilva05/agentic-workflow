import { resolve } from "node:path";
import { AskId, INTERACTIVE_ROLES, Stage } from "../formats/index.js";
import type { AdvanceResult, EngineOptions } from "../pipeline/engine.js";
import { approveDesign, designAwaitsApproval } from "./approve.js";
import type { ClientId } from "../formats/index.js";
import { ClaudeRunner } from "../runner/claude.js";
import { PassingJourneyRunner } from "../pipeline/journeys.js";
import { StubRunner } from "../runner/stub.js";
import type { RoleRunner } from "../runner/types.js";
import { ProjectStore } from "../store.js";
import { ensureDashboard } from "./dashboard-launch.js";
import { iterateAsk } from "./iterate.js";
import { newAsk, runAsk } from "./new.js";
import { detail, summary } from "./status.js";

export interface ProjectFlags {
  project: string;
}

export interface RunFlags extends ProjectFlags {
  runner: "claude" | "stub";
  commit: boolean;
  stopAfter?: string;
  /** commander sets this to false with --no-dashboard */
  dashboard: boolean;
}

/**
 * Starts (or reuses) this project's dashboard and opens it in the browser, so designs and reports
 * are one click away during the run. Only in a terminal: scripts and CI get no browser windows.
 */
async function dashboardFor(store: ProjectStore, flags: RunFlags, askId?: string): Promise<string | undefined> {
  if (!flags.dashboard || !process.stdout.isTTY || process.env.AGENTIC_NO_DASHBOARD) return undefined;
  const url = await ensureDashboard(store.root, askId ? `#${askId}` : "");
  if (url) console.log(`Dashboard: ${url}`);
  return url;
}

export function makeRunner(kind: RunFlags["runner"]): RoleRunner {
  if (kind === "stub") return new StubRunner();
  if (kind === "claude") return new ClaudeRunner();
  throw new Error(`Unknown runner "${kind}". Use claude or stub.`);
}

function engineOptions(flags: RunFlags, dashboardUrl?: string): EngineOptions {
  return {
    commit: flags.commit,
    ...(dashboardUrl && { dashboardUrl }),
    // The stub builds no apps, so its journeys always pass; the real runner runs `bun run --cwd journeys test:<client>`.
    ...(flags.runner === "stub" && { journeys: new PassingJourneyRunner() }),
    ...(flags.stopAfter && { stopAfter: Stage.parse(flags.stopAfter) }),
    onStage: (stage, role, client) => {
      const who = client ? `${role} (${client})` : role;
      const interactive = INTERACTIVE_ROLES.includes(role);
      console.log(`\n▶ ${stage}: ${who}${interactive ? " — interactive, end the session when it's done" : " — running on its own"}`);
    },
  };
}

function report(store: ProjectStore, result: AdvanceResult) {
  console.log("");
  for (const [client, why] of Object.entries(result.stopped)) console.log(`${client}: ${why}`);
  // A Designer's session that ended before the user approved: approve from here, or reopen it.
  const unapproved = Object.keys(result.stopped).filter((c) => result.meta.clients[c]?.stage === "design" && designAwaitsApproval(store, result.meta.id, c as ClientId));
  for (const c of unapproved) {
    console.log(`\n${c}'s design is written but not approved. Look at it on the dashboard (Designs tab), then either:`);
    console.log(`  orchestrator approve ${result.meta.id} ${c}     approve it as it is and carry on`);
    console.log(`  orchestrator run ${result.meta.id}             reopen the Designer to change it (it picks up where it left off)`);
  }
  if (unapproved.length) process.exitCode = 1;
  else if (Object.values(result.stopped).some((w) => w.startsWith("blocked"))) {
    console.log(`\nFix the cause, then resume with: orchestrator run ${result.meta.id}`);
    process.exitCode = 1;
  } else if (Object.values(result.stopped).some((w) => w.startsWith("paused: usage limit"))) {
    console.log(`\nThe account hit its usage limit. After it resets, resume with: orchestrator run ${result.meta.id}`);
    process.exitCode = 1;
  }
  if (result.leftovers?.length) {
    console.log(`\nUncommitted files in the project (no stage committed them; commit, ignore or delete each):`);
    for (const f of result.leftovers) console.log(`  ${f}`);
  }
  console.log("");
  console.log(detail(store, result.meta.id));
}

export async function runNew(request: string, flags: RunFlags) {
  const store = new ProjectStore(resolve(flags.project));
  // A new ask is the newest, which the dashboard shows first.
  const url = await dashboardFor(store, flags);
  report(store, await newAsk(store, makeRunner(flags.runner), request, engineOptions(flags, url)));
}

export async function runRun(askId: string, flags: RunFlags) {
  const store = new ProjectStore(resolve(flags.project));
  const id = AskId.parse(askId.toUpperCase());
  report(store, await runAsk(store, makeRunner(flags.runner), id, engineOptions(flags, await dashboardFor(store, flags, id))));
}

export async function runIterate(askId: string, change: string, flags: RunFlags) {
  const store = new ProjectStore(resolve(flags.project));
  const id = AskId.parse(askId.toUpperCase());
  report(store, await iterateAsk(store, makeRunner(flags.runner), id, change, engineOptions(flags, await dashboardFor(store, flags, id))));
}

export function runStatus(askId: string | undefined, flags: ProjectFlags) {
  const store = new ProjectStore(resolve(flags.project));
  console.log(askId ? detail(store, AskId.parse(askId.toUpperCase())) : summary(store));
}

export async function runApprove(askId: string, client: string, flags: ProjectFlags & { commit: boolean }) {
  const store = new ProjectStore(resolve(flags.project));
  const id = AskId.parse(askId.toUpperCase());
  const meta = approveDesign(store, id, client as ClientId, { commit: flags.commit });
  console.log(`Approved ${client}'s design for ${id}. ${client} is now at ${meta.clients[client]!.stage}.`);
  console.log(`Carry on with: orchestrator run ${id}`);
}
