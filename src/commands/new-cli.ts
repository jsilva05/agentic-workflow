import { resolve } from "node:path";
import { AskId } from "../formats/index.js";
import { ClaudeRunner } from "../runner/claude.js";
import { StubRunner } from "../runner/stub.js";
import type { RoleRunner } from "../runner/types.js";
import { ProjectStore } from "../store.js";
import { newAsk } from "./new.js";
import { detail, summary } from "./status.js";

export interface ProjectFlags {
  project: string;
}

export interface RunFlags extends ProjectFlags {
  runner: "claude" | "stub";
  commit: boolean;
}

export function makeRunner(kind: RunFlags["runner"]): RoleRunner {
  if (kind === "stub") return new StubRunner();
  if (kind === "claude") return new ClaudeRunner();
  throw new Error(`Unknown runner "${kind}". Use claude or stub.`);
}

export async function runNew(request: string, flags: RunFlags) {
  const store = new ProjectStore(resolve(flags.project));
  console.log("Starting the Architect. End the session when the tech note is written.\n");
  const outcome = await newAsk(store, makeRunner(flags.runner), request, { commit: flags.commit });
  console.log("");
  if (!outcome.ok) {
    console.error(`${outcome.meta.id} is blocked: ${outcome.error}`);
    process.exitCode = 1;
  }
  console.log(detail(store, outcome.meta.id));
}

export function runStatus(askId: string | undefined, flags: ProjectFlags) {
  const store = new ProjectStore(resolve(flags.project));
  console.log(askId ? detail(store, AskId.parse(askId.toUpperCase())) : summary(store));
}
