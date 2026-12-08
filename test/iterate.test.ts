import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { PassingJourneyRunner } from "../src/pipeline/journeys.js";
const passing = new PassingJourneyRunner();
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { initProject } from "../src/commands/init.js";
import { iterateAsk } from "../src/commands/iterate.js";
import { newAsk } from "../src/commands/new.js";
import type { AskMeta, TechNoteHeader } from "../src/formats/index.js";
import { planIteration } from "../src/pipeline/stages.js";
import { StubRunner, defaultContent } from "../src/runner/stub.js";
import type { RoleRun } from "../src/runner/types.js";
import { ProjectStore } from "../src/store.js";
import { loadToolkit } from "../src/toolkit.js";

let store: ProjectStore;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "agentic-iterate-"));
  initProject(root, { name: "demo", clients: { web: "web", android: "apps/android" } }, loadToolkit());
  // These tests were written for two reviewers (A and B); single-reviewer mode has its own tests.
  { const p = join(root, ".agentic/config.json"); const c = JSON.parse(readFileSync(p, "utf8")); writeFileSync(p, JSON.stringify({ ...c, review: { ...c.review, mode: "pair" } })); }
  store = new ProjectStore(root, () => new Date("2026-12-16T09:00:00.000Z"));
});

const doc = (header: string) => `---\n${header}\n---\n\n# Doc\n`;
/** A tech note per intake: the first for the original ask, the next for each iteration. */
const techNotes = (...headers: string[]) => {
  let n = 0;
  return new StubRunner((run, out) => (out.endsWith("tech-note.md") ? doc(headers[Math.min(n++, headers.length - 1)]!) : defaultContent(run, out)));
};
const runsOf = (r: StubRunner, role: string) => r.runs.filter((x) => x.role === role);
const opts = { journeys: passing, commit: false } as const;

describe("orchestrator iterate", () => {
  it("reopens a finished ask, plans it with the Architect and redoes only what the change affects", async () => {
    const runner = techNotes(
      "title: Share\ntrack: change\nclients: [web]",
      "title: Share\ntrack: change\nclients: [web]\nrestartFrom:\n  web: implementation",
    );
    await newAsk(store, runner, "Share a list by link", opts);
    expect(store.loadAsk("ASK-1").clients.web?.stage).toBe("done");
    const before = runner.runs.length;

    const { meta } = await iterateAsk(store, runner, "ASK-1", "Links expire after 7 days", opts);

    // Architect, then straight to implementation: no new analysis.
    // Architect, the journeys again (every iteration), then straight to implementation: no new analysis.
    expect(runner.runs.slice(before).map((r) => r.role)).toEqual(["architect", "qa-automation", "developer", "reviewer-a", "qa-exploratory"]);
    expect(meta.clients.web).toMatchObject({ stage: "done", round: 2, firstRound: 2 });
    expect(meta.iterations.map((i) => i.restartFrom)).toEqual([{ web: "analysis" }, { web: "implementation" }]);
    const types = store.loadEvents("ASK-1").map((e) => e.type);
    expect(types).toContain("ask.iterated");
    expect(types).toContain("iteration.planned");
    expect(types.filter((t) => t === "ask.completed")).toHaveLength(2);
  });

  it("gives the Architect the current tech note and the change, and the Developer a fresh round", async () => {
    const runner = techNotes("title: Share\ntrack: fix\nclients: [web]", "title: Share\ntrack: fix\nclients: [web]\nrestartFrom:\n  web: implementation");
    await newAsk(store, runner, "x", opts);
    await iterateAsk(store, runner, "ASK-1", "Links expire after 7 days", opts);

    const architect = runsOf(runner, "architect").at(-1)!;
    expect(architect.inputs).toEqual(["asks/ASK-1/tech-note.md", "asks/ASK-1/decisions.md", ".agentic/overview.md"]);
    expect(architect.task).toContain("iteration 2");
    expect(architect.task).toContain("Links expire after 7 days");
    expect(architect.task).toContain("web: done");

    const dev = runsOf(runner, "developer").at(-1)!;
    expect(dev.task).toContain("round 2");
    expect(dev.task).toContain("Links expire after 7 days");
    // The last iteration's findings are not this round's to-do list.
    expect(dev.inputs.some((p) => p.includes("reviews/") || p.includes("qa/"))).toBe(false);
  });

  it("has the Designer and Analyst update their own deliverables in place", async () => {
    const runner = techNotes("title: Share\ntrack: full\nclients: [web]", "title: Share\ntrack: full\nclients: [web]\nrestartFrom:\n  web: design");
    await newAsk(store, runner, "x", opts);
    await iterateAsk(store, runner, "ASK-1", "Add a QR code", opts);

    for (const [role, file] of [["designer", "web/design/design.md"], ["analyst", "web/implementation-detail.md"]] as const) {
      const run = runsOf(runner, role).at(-1)!;
      expect(run.inputs).toContain(`asks/ASK-1/${file}`);
      expect(run.task).toContain("Add a QR code");
    }
  });

  it("works on an ask still in progress, without moving a client forward", async () => {
    const runner = techNotes(
      "title: Share\ntrack: full\nclients: [web]",
      "title: Share\ntrack: full\nclients: [web]\nrestartFrom:\n  web: implementation",
    );
    await newAsk(store, runner, "x", { ...opts, journeys: passing, stopAfter: "design" });
    expect(store.loadAsk("ASK-1").clients.web?.stage).toBe("journeys");

    await iterateAsk(store, runner, "ASK-1", "y", { ...opts, journeys: passing, stopAfter: "intake" });
    // Asked for implementation, but analysis hasn't run yet: it still has to.
    expect(store.loadAsk("ASK-1").clients.web?.stage).toBe("analysis");
  });

  it("refuses to iterate an ask whose intake hasn't run", async () => {
    const runner = new StubRunner(() => undefined);
    await newAsk(store, runner, "x", opts);
    await expect(iterateAsk(store, runner, "ASK-1", "y", opts)).rejects.toThrow(/still waiting for the Architect/);
  });

  it("blocks restartFrom for a client the tech note doesn't list", async () => {
    const runner = techNotes("title: Share\ntrack: fix\nclients: [web]", "title: Share\ntrack: fix\nclients: [web]\nrestartFrom:\n  android: implementation");
    await newAsk(store, runner, "x", opts);
    const { stopped } = await iterateAsk(store, runner, "ASK-1", "y", opts);
    expect(stopped.web).toMatch(/restartFrom names clients the tech note doesn't list: android/);
  });
});

describe("planIteration", () => {
  const meta = (clients: AskMeta["clients"]): AskMeta => ({
    id: "ASK-1",
    title: "T",
    track: "full",
    clients,
    iterations: [{ n: 1, request: "x", createdAt: "2026-12-16T09:00:00.000Z" }],
    createdAt: "2026-12-16T09:00:00.000Z",
    updatedAt: "2026-12-16T09:00:00.000Z",
  });
  const header = (h: Partial<TechNoteHeader>): TechNoteHeader => ({ title: "T", track: "full", clients: ["web"], ...h });

  it("keeps counting rounds and clears the diff base", () => {
    const { clients } = planIteration(meta({ web: { stage: "done", round: 3, blocked: false, baseSha: "abc1234" } }), header({ restartFrom: { web: "implementation" } }));
    expect(clients.web).toEqual({ stage: "implementation", round: 4, blocked: false, firstRound: 4 });
  });

  it("doesn't skip a round a client was already sent back for", () => {
    const { clients } = planIteration(meta({ web: { stage: "implementation", round: 2, blocked: true } }), header({ restartFrom: { web: "implementation" } }));
    expect(clients.web).toMatchObject({ stage: "implementation", round: 2, firstRound: 2, blocked: false });
  });

  it("restarts a client with no restartFrom, or a new one, from the start of its track", () => {
    const { clients, restartFrom } = planIteration(
      meta({ web: { stage: "done", round: 1, blocked: false } }),
      header({ track: "change", clients: ["web", "android"] }),
    );
    expect(restartFrom).toEqual({ web: "analysis", android: "analysis" });
    expect(clients.android).toEqual({ stage: "analysis", round: 0, blocked: false });
  });

  it("moves a restart stage the track doesn't have to the next one it does", () => {
    const { restartFrom } = planIteration(meta({ web: { stage: "done", round: 1, blocked: false } }), header({ track: "fix", restartFrom: { web: "design" } }));
    expect(restartFrom).toEqual({ web: "implementation" });
  });

  it("leaves clients the change doesn't touch where they are", () => {
    const { clients } = planIteration(
      meta({ web: { stage: "done", round: 1, blocked: false }, android: { stage: "qa", round: 1, blocked: false } }),
      header({ clients: ["web"] }),
    );
    expect(clients.android).toEqual({ stage: "qa", round: 1, blocked: false });
  });
});

describe("review loop limit", () => {
  it("counts maxRounds from the iteration's first round", async () => {
    let n = 0;
    const runner = new StubRunner((run: RoleRun, out) => {
      if (out.endsWith("tech-note.md")) {
        return doc(n++ === 0 ? "title: T\ntrack: fix\nclients: [web]" : "title: T\ntrack: fix\nclients: [web]\nrestartFrom:\n  web: implementation");
      }
      // Reviews fail in iteration 2 only, so its rounds are 2, 3, 4.
      if (out.includes("/reviews/") && out.endsWith(".md") && n > 1) {
        return doc(`client: web\nround: ${/round-(\d+)/.exec(out)![1]}\nreviewer: reviewer-a\nverdict: changes_requested\nblocking: 1`);
      }
      return defaultContent(run, out);
    });
    await newAsk(store, runner, "x", opts);
    const { stopped } = await iterateAsk(store, runner, "ASK-1", "y", opts);

    expect(stopped.web).toMatch(/after 3 round\(s\)/);
    expect(store.loadEvents("ASK-1").find((e) => e.type === "loop.escalated")).toMatchObject({ rounds: 3 });
    expect(runsOf(runner, "developer").map((r) => /round (\d+)/.exec(r.task)![1])).toEqual(["1", "2", "3", "4"]);
  });
});
