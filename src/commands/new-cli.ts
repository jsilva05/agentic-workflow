import { resolve } from "node:path";
import { AskId, INTERACTIVE_ROLES, Stage } from "../formats/index.js";
import type { AdvanceResult, EngineOptions } from "../pipeline/engine.js";
import { ClaudeRunner } from "../runner/claude.js";
import { PassingJourneyRunner } from "../pipeline/journeys.js";
import { StubRunner } from "../runner/stub.js";
import type { RoleRunner } from "../runner/types.js";
import { ProjectStore } from "../store.js";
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
}

export function makeRunner(kind: RunFlags["runner"]): RoleRunner {
  if (kind === "stub") return new StubRunner();
  if (kind === "claude") return new ClaudeRunner();
  throw new Error(`Unknown runner "${kind}". Use claude or stub.`);
}

function engineOptions(flags: RunFlags): EngineOptions {
  return {
    commit: flags.commit,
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
  if (Object.values(result.stopped).some((w) => w.startsWith("blocked"))) {
    console.log(`\nFix the cause, then resume with: orchestrator run ${result.meta.id}`);
    process.exitCode = 1;
  }
  console.log("");
  console.log(detail(store, result.meta.id));
}

export async function runNew(request: string, flags: RunFlags) {
  const store = new ProjectStore(resolve(flags.project));
  report(store, await newAsk(store, makeRunner(flags.runner), request, engineOptions(flags)));
}

export async function runRun(askId: string, flags: RunFlags) {
  const store = new ProjectStore(resolve(flags.project));
  report(store, await runAsk(store, makeRunner(flags.runner), AskId.parse(askId.toUpperCase()), engineOptions(flags)));
}

export async function runIterate(askId: string, change: string, flags: RunFlags) {
  const store = new ProjectStore(resolve(flags.project));
  report(store, await iterateAsk(store, makeRunner(flags.runner), AskId.parse(askId.toUpperCase()), change, engineOptions(flags)));
}

export function runStatus(askId: string | undefined, flags: ProjectFlags) {
  const store = new ProjectStore(resolve(flags.project));
  console.log(askId ? detail(store, AskId.parse(askId.toUpperCase())) : summary(store));
}
