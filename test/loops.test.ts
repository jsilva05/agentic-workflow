import { execFileSync } from "node:child_process";
import { PassingJourneyRunner } from "../src/pipeline/journeys.js";
const passing = new PassingJourneyRunner();
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { initProject } from "../src/commands/init.js";
import { newAsk, runAsk } from "../src/commands/new.js";
import { ProjectConfig } from "../src/formats/index.js";
import { StubRunner, defaultContent } from "../src/runner/stub.js";
import type { RoleRun } from "../src/runner/types.js";
import { ProjectStore } from "../src/store.js";
import { loadToolkit } from "../src/toolkit.js";

let root: string;
let store: ProjectStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agentic-loops-"));
  initProject(root, { name: "demo", clients: { web: "web" } }, loadToolkit());
  // These tests were written for two reviewers (A and B); single-reviewer mode has its own tests.
  { const p = join(root, ".agentic/config.json"); const c = JSON.parse(readFileSync(p, "utf8")); writeFileSync(p, JSON.stringify({ ...c, review: { ...c.review, mode: "pair" } })); }
  store = new ProjectStore(root);
});

const doc = (header: string) => `---\n${header}\n---\n\n# Doc\n`;
const roundOf = (out: string) => Number(/round-(\d+)/.exec(out)![1]);
const review = (verdict: "pass" | "changes_requested") => (run: RoleRun, out: string) =>
  doc(`client: web\nround: ${roundOf(out)}\nreviewer: ${run.role}\nverdict: ${verdict}\nblocking: ${verdict === "pass" ? 0 : 2}`);
const qa = (verdict: "pass" | "fail") => (run: RoleRun, out: string) =>
  doc(`client: web\nround: ${roundOf(out)}\nkind: ${run.role === "qa-automation" ? "automation" : "exploratory"}\nverdict: ${verdict}\nblocking: ${verdict === "pass" ? 0 : 1}`);

/** Stub whose review/QA verdicts come from `decide(role, round)`; everything else valid. */
function stub(track: string, decide: (role: string, round: number) => "pass" | "fail" = () => "pass") {
  return new StubRunner((run, out) => {
    if (out.endsWith("tech-note.md")) return doc(`title: T\ntrack: ${track}\nclients: [web]`);
    if (out.includes("/reviews/")) return review(decide(run.role, roundOf(out)) === "pass" ? "pass" : "changes_requested")(run, out);
    if (out.includes("/qa/")) return qa(decide(run.role, roundOf(out)))(run, out);
    return defaultContent(run, out);
  });
}
const steps = (r: StubRunner) => r.runs.map((x) => `${x.role}${/round-(\d+)/.exec(x.outputs[0] ?? "")?.[1] ? `#${roundOf(x.outputs[0]!)}` : ""}`);
const setConfig = (patch: object) => {
  const path = join(root, ".agentic/config.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), ...patch }));
};

describe("single reviewer (the default)", () => {
  it("one reviewer reviews each round, and checks the fix after a send-back", async () => {
    setConfig({ review: { mode: "single" } });
    const runner = stub("full", (role, round) => (role === "reviewer" && round === 1 ? "fail" : "pass"));
    const { meta } = await newAsk(store, runner, "x", { journeys: passing, commit: false });

    expect(steps(runner).filter((s) => s.startsWith("reviewer"))).toEqual(["reviewer#1", "reviewer#2"]);
    expect(runner.runs.find((r) => r.role === "reviewer")!.outputs).toEqual(["asks/ASK-1/web/reviews/round-1-reviewer.md"]);
    expect(meta.clients.web).toMatchObject({ stage: "done", round: 2 });
  });

  it("is what a new project gets", () => {
    const config = JSON.parse(readFileSync(join(root, ".agentic/config.json"), "utf8"));
    expect(ProjectConfig.parse({ ...config, review: undefined }).review.mode).toBe("single");
  });
});

describe("review loop", () => {
  it("from round 2, reruns only the reviewers who blocked", async () => {
    setConfig({ review: { mode: "pair", secondReviewer: "always" } });
    const runner = stub("change", (role, round) => (role === "reviewer-b" && round === 1 ? "fail" : "pass"));
    const { meta } = await newAsk(store, runner, "x", { journeys: passing, commit: false });

    // Reviewer A passed round 1 and isn't asked again; Reviewer B, who blocked, checks the fix.
    expect(steps(runner)).toEqual(["architect", "qa-automation", "analyst", "developer#1", "reviewer-a#1", "reviewer-b#1", "developer#2", "reviewer-b#2", "qa-exploratory#2"]);
    expect(meta.clients.web).toMatchObject({ stage: "done", round: 2 });
  });

  it("reruns every reviewer when the work came back from QA, not from review", async () => {
    setConfig({ review: { mode: "pair", secondReviewer: "always" } });
    const runner = stub("change", (role, round) => (role === "qa-exploratory" && round === 1 ? "fail" : "pass"));
    await newAsk(store, runner, "x", { journeys: passing, commit: false });

    // Both passed round 1, but neither has seen round 2's changes.
    expect(steps(runner)).toEqual(["architect", "qa-automation", "analyst", "developer#1", "reviewer-a#1", "reviewer-b#1", "qa-exploratory#1", "developer#2", "reviewer-a#2", "reviewer-b#2", "qa-exploratory#2"]);
  });

  it("sends blocking review findings back to the Developer, then moves on when they pass", async () => {
    const runner = stub("change", (role, round) => (role === "reviewer-a" && round === 1 ? "fail" : "pass"));
    const { meta } = await newAsk(store, runner, "x", { journeys: passing, commit: false });

    expect(steps(runner)).toEqual(["architect", "qa-automation", "analyst", "developer#1", "reviewer-a#1", "developer#2", "reviewer-a#2", "qa-exploratory#2"]);
    expect(meta.clients.web).toMatchObject({ stage: "done", round: 2 });

    const dev2 = runner.runs[5]!;
    expect(dev2.inputs).toContain("asks/ASK-1/web/reviews/round-1-reviewer-a.md");
    expect(dev2.task).toContain("Fix every blocking finding in: asks/ASK-1/web/reviews/round-1-reviewer-a.md");

    // The round-2 reviewer sees what round 1 asked for, so it checks the fix rather than reversing it unseen.
    const review2 = runner.runs[6]!;
    expect(review2.role).toBe("reviewer-a");
    expect(review2.inputs).toContain("asks/ASK-1/web/reviews/round-1-reviewer-a.md");
    expect(review2.task).toContain("Earlier rounds' reviews: asks/ASK-1/web/reviews/round-1-reviewer-a.md");
    // Round 1 had none.
    expect(runner.runs[4]!.inputs.some((p) => /\/reviews\/round-.*\.md$/.test(p))).toBe(false);

    const rounds = store.loadEvents("ASK-1").filter((e) => e.type === "loop.round");
    expect(rounds.map((e) => e.type === "loop.round" && `${e.loop}#${e.round}:${e.verdict}:${e.blockingFindings}`)).toEqual([
      "gate#1:pass:0",
      "review#1:changes_requested:2",
      "gate#2:pass:0",
      "review#2:pass:0",
      "qa#2:pass:0",
      "parity#2:pass:0",
    ]);
  });

  it("only passes on the reports that failed", async () => {
    setConfig({ review: { mode: "pair", secondReviewer: "always" } });
    const runner = stub("change", (role, round) => (role === "reviewer-b" && round === 1 ? "fail" : "pass"));
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    const dev2 = runner.runs.find((r) => r.role === "developer" && r.outputs[0]!.includes("round-2"))!;
    expect(dev2.inputs).toContain("asks/ASK-1/web/reviews/round-1-reviewer-b.md");
    expect(dev2.inputs).not.toContain("asks/ASK-1/web/reviews/round-1-reviewer-a.md");
  });

  it("escalates after maxRounds, and run gives it one more round", async () => {
    setConfig({ loops: { maxRounds: 2 } });
    const runner = stub("fix", (role) => (role === "reviewer-a" ? "fail" : "pass"));
    const first = await newAsk(store, runner, "x", { journeys: passing, commit: false });

    expect(steps(runner)).toEqual(["architect", "qa-automation", "developer#1", "reviewer-a#1", "developer#2", "reviewer-a#2"]);
    expect(first.stopped.web).toMatch(/still has 2 blocking finding\(s\) after 2 round\(s\)/);
    expect(first.meta.clients.web).toMatchObject({ stage: "implementation", round: 3, blocked: true });
    expect(store.loadEvents("ASK-1").some((e) => e.type === "loop.escalated")).toBe(true);

    await runAsk(store, runner, "ASK-1", { journeys: passing, commit: false });
    expect(steps(runner).slice(6)).toEqual(["developer#3", "reviewer-a#3"]);
  });

  it("gives reviewers the spec and the diff, never the Developer's report", async () => {
    const runner = stub("full");
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    const reviewer = runner.runs.find((r) => r.role === "reviewer-a")!;
    expect(reviewer.inputs).toEqual([
      "asks/ASK-1/tech-note.md",
      "asks/ASK-1/web/design/design.md",
      "asks/ASK-1/web/implementation-detail.md",
      "asks/ASK-1/web/reviews/round-1.diff",
    ]);
    expect(reviewer.inputs.some((i) => i.includes("/dev/"))).toBe(false);
  });

  it("blocks when a review's verdict contradicts its blocking count", async () => {
    const runner = new StubRunner((run, out) =>
      out.includes("/reviews/round-")
        ? doc(`client: web\nround: 1\nreviewer: reviewer-a\nverdict: pass\nblocking: 3`)
        : out.endsWith("tech-note.md")
          ? doc("title: T\ntrack: fix\nclients: [web]")
          : defaultContent(run, out),
    );
    const { stopped } = await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(stopped.web).toMatch(/blocked at review: .*verdict must be pass exactly when blocking is 0/);
  });
});

describe("which checkers run", () => {
  it("second reviewer runs on the full track by default only", async () => {
    const full = stub("full");
    await newAsk(store, full, "x", { journeys: passing, commit: false });
    expect(steps(full)).toContain("reviewer-b#1");

    const fix = stub("fix");
    await newAsk(store, fix, "y", { journeys: passing, commit: false });
    expect(steps(fix)).not.toContain("reviewer-b#1");
  });

  it("follows secondReviewer: never and always", async () => {
    setConfig({ review: { mode: "pair", secondReviewer: "never" } });
    const never = stub("full");
    await newAsk(store, never, "x", { journeys: passing, commit: false });
    expect(steps(never)).not.toContain("reviewer-b#1");

    setConfig({ review: { mode: "pair", secondReviewer: "always" } });
    const always = stub("fix");
    await newAsk(store, always, "y", { journeys: passing, commit: false });
    expect(steps(always)).toContain("reviewer-b#1");
  });

  it("runs exploratory QA by default, and skips it when turned off", async () => {
    const on = stub("fix");
    await newAsk(store, on, "x", { journeys: passing, commit: false });
    expect(steps(on).slice(-2)).toEqual(["reviewer-a#1", "qa-exploratory#1"]);

    setConfig({ qa: { exploratory: false } });
    const off = stub("fix");
    const { meta } = await newAsk(store, off, "y", { journeys: passing, commit: false });
    expect(steps(off).at(-1)).toBe("reviewer-a#1");
    expect(meta.clients.web?.stage).toBe("done");
  });
});

describe("QA loop", () => {
  it("sends exploratory QA failures back to the Developer, who then goes through the gate and review again", async () => {
    setConfig({ qa: { exploratory: true } });
    const runner = stub("fix", (role, round) => (role === "qa-exploratory" && round === 1 ? "fail" : "pass"));
    const { meta } = await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(steps(runner)).toEqual(["architect", "qa-automation", "developer#1", "reviewer-a#1", "qa-exploratory#1", "developer#2", "reviewer-a#2", "qa-exploratory#2"]);
    expect(runner.runs[5]!.inputs).toEqual(["asks/ASK-1/tech-note.md", "asks/ASK-1/journeys.md", "asks/ASK-1/web/qa/round-1-exploratory.md"]);
    expect(meta.clients.web?.stage).toBe("done");
  });
});

describe("review diff", () => {
  it("in git: shows every change to the client's code since before round 1, new files included", async () => {
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
    git("init", "-q");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    mkdirSync(join(root, "web"));
    writeFileSync(join(root, "web/old.js"), "old\n");
    git("add", "-A");
    git("commit", "-qm", "base");

    const runner = new StubRunner((run, out) => {
      if (out.endsWith("tech-note.md")) return doc("title: T\ntrack: fix\nclients: [web]");
      if (out.includes("/dev/round-")) {
        writeFileSync(join(root, "web/old.js"), "changed\n");
        writeFileSync(join(root, "web/new.js"), "brand new\n");
      }
      return defaultContent(run, out);
    });
    await newAsk(store, runner, "x", { journeys: passing, commit: false });

    const diff = readFileSync(join(root, "asks/ASK-1/web/reviews/round-1.diff"), "utf8");
    expect(diff).toContain("+changed");
    expect(diff).toContain("+brand new");
    expect(git("status", "--porcelain", "web/new.js")).toBe("?? web/new.js"); // left untracked, as it was
  });

  it("outside git: lists the files from the dev report's header", async () => {
    const runner = new StubRunner((run, out) =>
      out.endsWith("tech-note.md")
        ? doc("title: T\ntrack: fix\nclients: [web]")
        : out.includes("/dev/round-")
          ? doc("client: web\nround: 1\nstatus: done\nfilesChanged: [web/a.js, web/b.js]")
          : defaultContent(run, out),
    );
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    const diff = readFileSync(join(root, "asks/ASK-1/web/reviews/round-1.diff"), "utf8");
    expect(diff).toContain("# web/a.js");
    expect(diff).toContain("# web/b.js");
  });
});
