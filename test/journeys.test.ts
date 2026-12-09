import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { initProject } from "../src/commands/init.js";
import { iterateAsk } from "../src/commands/iterate.js";
import { newAsk, runAsk } from "../src/commands/new.js";
import type { ClientId } from "../src/formats/index.js";
import { BunJourneyRunner, PassingJourneyRunner, type JourneyRunner } from "../src/pipeline/journeys.js";
import { StubRunner, defaultContent } from "../src/runner/stub.js";
import { ProjectStore } from "../src/store.js";
import { loadToolkit } from "../src/toolkit.js";

let root: string;
let store: ProjectStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agentic-journeys-"));
  initProject(root, { name: "demo", clients: { web: "web", android: "android" } }, loadToolkit());
  // These tests were written for two reviewers (A and B); single-reviewer mode has its own tests.
  { const p = join(root, ".agentic/config.json"); const c = JSON.parse(readFileSync(p, "utf8")); writeFileSync(p, JSON.stringify({ ...c, review: { ...c.review, mode: "pair" } })); }
  store = new ProjectStore(root);
});

const doc = (header: string) => `---\n${header}\n---\n\n# Doc\n`;
const techNote = (track: string, clients = "[web, android]", extra = "") => doc(`title: Share\ntrack: ${track}\nclients: ${clients}${extra}`);
const steps = (r: StubRunner) => r.runs.map((x) => `${x.role}${x.client ? `/${x.client}` : ""}`);

/** Journeys that fail for the listed (client, call number) pairs: "web#1" is web's first run. */
class ScriptedJourneys implements JourneyRunner {
  readonly calls: string[] = [];
  constructor(private readonly failing: string[]) {}
  run(_root: string, client: ClientId) {
    const n = this.calls.filter((c) => c.startsWith(`${client}#`)).length + 1;
    const key = `${client}#${n}`;
    this.calls.push(key);
    const passed = !this.failing.includes(key);
    return { passed, output: passed ? "3 pass" : `(fail) sharing a list > act Share didn't happen (${key})` };
  }
}

describe("the journeys stage", () => {
  it("runs once per ask, after every client's design and before any client is planned", async () => {
    const runner = new StubRunner((run, out) => (out.endsWith("tech-note.md") ? techNote("full") : defaultContent(run, out)));
    await newAsk(store, runner, "x", { commit: false, journeys: new PassingJourneyRunner() });

    expect(steps(runner).slice(0, 5)).toEqual(["architect", "designer/web", "designer/android", "qa-automation", "analyst/web"]);
    const qa = runner.runs[3]!;
    expect(qa.inputs).toEqual(["asks/ASK-1/tech-note.md", "asks/ASK-1/web/design/design.md", "asks/ASK-1/android/design/design.md", ".agentic/overview.md"]);
    expect(qa.outputs).toEqual(["asks/ASK-1/journeys.md"]);
    expect(qa.task).toContain("before any of them is built");
    expect(store.loadAsk("ASK-1").iterations[0]!.journeysWritten).toBe(true);
    // The contracts, journeys and fixtures are deliverables of the stage.
    const done = store.loadEvents("ASK-1").find((e) => e.type === "stage.completed" && e.stage === "journeys");
    expect(done).toMatchObject({ deliverables: ["journeys.md", "../../contract/Stub.json", "../../journeys/stub.test.ts", "../../journeys/fixtures/stub.json"] });
  });

  it("blocks every client when journeys.md lists files that don't exist", async () => {
    const runner = new StubRunner((run, out) => {
      if (out.endsWith("tech-note.md")) return techNote("change");
      if (out.endsWith("journeys.md")) return doc('journeys:\n  - "journeys/missing.test.ts"');
      return defaultContent(run, out);
    });
    const { stopped } = await newAsk(store, runner, "x", { commit: false, journeys: new PassingJourneyRunner() });
    expect(stopped.web).toMatch(/blocked at journeys: .*journeys\/missing\.test\.ts/);
    expect(stopped.android).toMatch(/blocked at journeys/);
    expect(steps(runner)).toEqual(["architect", "qa-automation"]);
  });

  it("reruns on every iteration, before any client builds the change", async () => {
    let n = 0;
    const runner = new StubRunner((run, out) =>
      out.endsWith("tech-note.md") ? (n++ === 0 ? techNote("change") : techNote("change", "[web, android]", '\nrestartFrom:\n  web: "implementation"\n  android: "implementation"')) : defaultContent(run, out),
    );
    await newAsk(store, runner, "x", { commit: false, journeys: new PassingJourneyRunner() });
    const before = runner.runs.length;
    await iterateAsk(store, runner, "ASK-1", "Links expire after 7 days", { commit: false, journeys: new PassingJourneyRunner() });

    expect(steps(runner).slice(before)).toEqual(["architect", "qa-automation", "developer/web", "reviewer-a/web", "qa-exploratory/web", "developer/android", "reviewer-a/android", "qa-exploratory/android"]);
    expect(runner.runs[before + 1]!.task).toContain("Links expire after 7 days");
  });
});

describe("the journeys gate", () => {
  it("sends failing journeys back to the Developer before any reviewer runs", async () => {
    const runner = new StubRunner((run, out) => (out.endsWith("tech-note.md") ? techNote("fix", "[web]") : defaultContent(run, out)));
    const journeys = new ScriptedJourneys(["web#1"]);
    const { meta } = await newAsk(store, runner, "x", { commit: false, journeys });

    expect(steps(runner)).toEqual(["architect", "qa-automation", "developer/web", "developer/web", "reviewer-a/web", "qa-exploratory/web"]);
    expect(journeys.calls).toEqual(["web#1", "web#2", "web#3"]); // gate round 1, gate round 2, parity
    const dev2 = runner.runs[3]!;
    expect(dev2.inputs).toContain("asks/ASK-1/web/journeys/gate-round-1.txt");
    expect(dev2.task).toContain("Fix every blocking finding in: asks/ASK-1/web/journeys/gate-round-1.txt");
    expect(readFileSync(join(root, "asks/ASK-1/web/journeys/gate-round-1.txt"), "utf8")).toMatch(/^# Journeys gate on web: FAILED[\s\S]*act Share didn't happen/);
    expect(meta.clients.web).toMatchObject({ stage: "done", round: 2 });
  });

  it("escalates when the journeys keep failing", async () => {
    const runner = new StubRunner((run, out) => (out.endsWith("tech-note.md") ? techNote("fix", "[web]") : defaultContent(run, out)));
    const { stopped, meta } = await newAsk(store, runner, "x", { commit: false, journeys: new ScriptedJourneys(["web#1", "web#2", "web#3"]) });
    expect(stopped.web).toMatch(/journeys still fail on web after 3 round\(s\)/);
    expect(meta.clients.web).toMatchObject({ stage: "implementation", round: 4, blocked: true });
    expect(steps(runner).filter((s) => s.startsWith("reviewer"))).toEqual([]);
  });
});

describe("parity", () => {
  it("waits for every client, then sends only the failing one back", async () => {
    const runner = new StubRunner((run, out) => (out.endsWith("tech-note.md") ? techNote("fix") : defaultContent(run, out)));
    // web passes its gate, android passes its gate; at parity android fails once.
    const journeys = new ScriptedJourneys(["android#2"]);
    const { meta, stopped } = await newAsk(store, runner, "x", { commit: false, journeys });

    expect(journeys.calls).toEqual(["web#1", "android#1", "web#2", "android#2", "android#3", "web#3", "android#4"]);
    expect(steps(runner).slice(-3)).toEqual(["developer/android", "reviewer-a/android", "qa-exploratory/android"]);
    const devAgain = runner.runs.filter((r) => r.role === "developer" && r.client === "android").at(-1)!;
    expect(devAgain.inputs).toContain("asks/ASK-1/android/journeys/parity-round-1.txt");
    expect(stopped).toEqual({ web: "done", android: "done" });
    expect(meta.clients.android).toMatchObject({ stage: "done", round: 2 });
    const parity = store.loadEvents("ASK-1").filter((e) => e.type === "loop.round" && e.loop === "parity");
    expect(parity.map((e) => e.type === "loop.round" && `${e.client}:${e.verdict}`)).toEqual(["web:pass", "android:changes_requested", "web:pass", "android:pass"]);
  });

  it("isn't reached while another client is still working", async () => {
    let webBlocked = true;
    const runner = new StubRunner((run, out) => {
      if (out.endsWith("tech-note.md")) return techNote("fix");
      if (webBlocked && run.client === "web" && out.includes("/dev/")) return doc('client: web\nround: 1\nstatus: blocked\nblockers:\n  - "no API key"');
      return defaultContent(run, out);
    });
    const journeys = new ScriptedJourneys([]);
    const { stopped } = await newAsk(store, runner, "x", { commit: false, journeys });
    expect(stopped.web).toMatch(/Developer is blocked/);
    expect(stopped.android).toBe("waiting at parity for the other clients");
    expect(journeys.calls).toEqual(["android#1"]); // android's gate only

    webBlocked = false;
    const { stopped: after } = await runAsk(store, runner, "ASK-1", { commit: false, journeys });
    // web's gate, then parity on both.
    expect(journeys.calls).toEqual(["android#1", "web#1", "web#2", "android#2"]);
    expect(after).toEqual({ web: "done", android: "done" });
  });
});

describe("BunJourneyRunner", () => {
  it("fails with a clear message when the project has no journeys yet", () => {
    const r = new BunJourneyRunner().run(root, "web");
    expect(r).toEqual({ passed: false, output: expect.stringContaining("No journeys/package.json") });
  });

  it("runs the client's journeys script and reports its result", () => {
    const dir = join(root, "journeys");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { "test:web": "echo all good", "test:android": "echo broken && exit 1" } }));
    expect(new BunJourneyRunner().run(root, "web")).toMatchObject({ passed: true, output: expect.stringContaining("all good") });
    expect(new BunJourneyRunner().run(root, "android")).toMatchObject({ passed: false, output: expect.stringContaining("broken") });
    rmSync(dir, { recursive: true });
    expect(existsSync(dir)).toBe(false);
  });
});

