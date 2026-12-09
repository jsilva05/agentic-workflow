import { execFileSync } from "node:child_process";
import { PassingJourneyRunner } from "../src/pipeline/journeys.js";
const passing = new PassingJourneyRunner();
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { initProject } from "../src/commands/init.js";
import { newAsk, runAsk } from "../src/commands/new.js";
import { detail, summary } from "../src/commands/status.js";
import { approveDesign, designAwaitsApproval } from "../src/commands/approve.js";
import { DevReportHeader, ProjectConfig, TechNoteHeader, parseDeliverable } from "../src/formats/index.js";
import { allowedToolsFor, loadInstructions, skillReading } from "../src/roles.js";
import { allowedToolsArgs, readSessionUsage, readUsage, readUsageLimit, transcriptPath } from "../src/runner/claude.js";
import { StubRunner, defaultContent } from "../src/runner/stub.js";
import type { RoleRun, RunResult } from "../src/runner/types.js";
import { ProjectStore } from "../src/store.js";
import { loadToolkit } from "../src/toolkit.js";

let root: string;
let store: ProjectStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agentic-pipeline-"));
  initProject(root, { name: "demo", clients: { web: "web", android: "apps/android" } }, loadToolkit());
  // These tests were written for two reviewers (A and B); single-reviewer mode has its own tests.
  { const p = join(root, ".agentic/config.json"); const c = JSON.parse(readFileSync(p, "utf8")); writeFileSync(p, JSON.stringify({ ...c, review: { ...c.review, mode: "pair" } })); }
  store = new ProjectStore(root, () => new Date("2026-12-16T09:00:00.000Z"));
});

const doc = (header: string) => `---\n${header}\n---\n\n# Doc\n`;
/** Stub that uses `overrides` for outputs whose path ends with a key, valid defaults otherwise. */
const stub = (overrides: Record<string, (run: RoleRun) => string | undefined> = {}) =>
  new StubRunner((run, out) => {
    const key = Object.keys(overrides).find((k) => out.endsWith(k));
    return key ? overrides[key]!(run) : defaultContent(run, out);
  });
const techNote = (track: string, clients = "[web]") => () => doc(`title: Share by link\ntrack: ${track}\nclients: ${clients}`);
const steps = (r: StubRunner) => r.runs.map((x) => `${x.role}${x.client ? `/${x.client}` : ""}`);

describe("intake", () => {
  it("runs the Architect interactively with only the overview as input", async () => {
    const runner = stub();
    await newAsk(store, runner, "Share a list by link", { journeys: passing, commit: false, stopAfter: "intake" });

    const run = runner.runs[0]!;
    expect(run).toMatchObject({ role: "architect", model: "opus", interactive: true, cwd: root });
    expect(run.inputs).toEqual([".agentic/overview.md"]);
    expect(run.outputs).toEqual(["asks/ASK-1/tech-note.md", "asks/ASK-1/decisions.md"]);
    expect(run.task).toContain("Share a list by link");
    expect(run.task).toContain("Clients in this project: web, android.");
    expect(run.instructions).toContain("# Role: Architect");
    expect(runner.runs).toHaveLength(1);
  });

  it("takes title, track and clients from the tech note", async () => {
    const { meta } = await newAsk(store, stub({ "tech-note.md": techNote("change") }), "x", { journeys: passing, commit: false, stopAfter: "intake" });
    expect(meta).toMatchObject({ id: "ASK-1", title: "Share by link", track: "change" });
    expect(meta.clients).toEqual({ web: { stage: "journeys", round: 0, blocked: false } });
    expect(store.loadEvents("ASK-1").map((e) => e.type)).toEqual(["ask.created", "stage.started", "track.set", "stage.completed"]);
  });

  it("numbers asks one after another", async () => {
    await newAsk(store, stub(), "first", { journeys: passing, commit: false, stopAfter: "intake" });
    const { meta } = await newAsk(store, stub(), "second", { journeys: passing, commit: false, stopAfter: "intake" });
    expect(meta.id).toBe("ASK-2");
  });

  it.each([
    ["no tech note", () => undefined, /did not write/],
    ["no header", () => "# just markdown", /missing YAML header/],
    ["bad track", () => doc("title: X\ntrack: huge\nclients: [web]"), /track/],
    ["unknown client", () => doc("title: X\ntrack: fix\nclients: [ios]"), /not in this project: ios/],
  ])("blocks every client when the Architect leaves %s", async (_, content, error) => {
    const { meta, stopped } = await newAsk(store, stub({ "tech-note.md": content }), "x", { journeys: passing, commit: false });
    expect(stopped.web).toMatch(error);
    expect(Object.values(meta.clients).every((c) => c.blocked && c.stage === "intake")).toBe(true);
    expect(store.loadEvents(meta.id).at(-1)?.type).toBe("stage.failed");
  });

  it("blocks instead of crashing when Claude Code can't be started", async () => {
    const runner = { run: () => Promise.reject(new Error('"claude" not found')) };
    const { meta, stopped } = await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(stopped.web).toMatch(/not found/);
    expect(meta.clients.web?.blocked).toBe(true);
  });
});

describe("tracks", () => {
  it("full: all designs first (you're at the keyboard), then the shared journeys once, then each client's build, review and exploratory QA, then parity", async () => {
    const runner = stub({ "tech-note.md": techNote("full", "[web, android]") });
    const journeys = new PassingJourneyRunner();
    const { meta, stopped } = await newAsk(store, runner, "x", { journeys, commit: false });

    expect(steps(runner)).toEqual([
      "architect",
      "designer/web",
      "designer/android",
      "qa-automation",
      "analyst/web",
      "developer/web",
      "reviewer-a/web",
      "reviewer-b/web",
      "qa-exploratory/web",
      "analyst/android",
      "developer/android",
      "reviewer-a/android",
      "reviewer-b/android",
      "qa-exploratory/android",
    ]);
    // The gate after each client's round, then parity on both.
    expect(journeys.calls).toEqual(["web", "android", "web", "android"]);
    expect(stopped).toEqual({ web: "done", android: "done" });
    expect(Object.values(meta.clients).map((c) => c.stage)).toEqual(["done", "done"]);
    expect(store.loadEvents("ASK-1").at(-1)?.type).toBe("ask.completed");
  });

  it("passes on only the previous deliverables, never more", async () => {
    const runner = stub({ "tech-note.md": techNote("full") });
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    const [, designer, journeys, analyst, developer] = runner.runs; // tech note lists web only

    expect(designer!.inputs).toEqual(["asks/ASK-1/tech-note.md", ".agentic/overview.md"]);
    // QA writes the shared journeys from the spec and every client's design.
    expect(journeys).toMatchObject({ role: "qa-automation", inputs: ["asks/ASK-1/tech-note.md", "asks/ASK-1/web/design/design.md", ".agentic/overview.md"] });
    expect(journeys!.client).toBeUndefined();
    // The Analyst and the Developer also get QA's journeys.md: its criteria table and notes for the Developers.
    expect(analyst!.inputs).toEqual(["asks/ASK-1/tech-note.md", "asks/ASK-1/web/design/design.md", "asks/ASK-1/journeys.md", ".agentic/overview.md"]);
    expect(analyst!.task).toContain("bun run --cwd journeys test:web");
    expect(developer!.inputs).toEqual(["asks/ASK-1/web/implementation-detail.md", "asks/ASK-1/tech-note.md", "asks/ASK-1/journeys.md"]);
    expect(developer!.outputs).toEqual(["asks/ASK-1/web/dev/round-1.md"]);
    expect(developer!.task).toContain("The web code is in web/");
    expect(developer!.task).toContain("bun run --cwd journeys test:web");
    // Every role is told to stop what it starts in the background: a server left running holds the run up.
    expect(developer!.task).toContain("stop it before you finish");
  });

  it("change: skips design", async () => {
    const runner = stub({ "tech-note.md": techNote("change") });
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(steps(runner)).toEqual(["architect", "qa-automation", "analyst/web", "developer/web", "reviewer-a/web", "qa-exploratory/web"]);
    expect(runner.runs[1]!.inputs).not.toContain("asks/ASK-1/web/design/design.md");
  });

  it("fix: goes straight to the Developer, who works from the tech note", async () => {
    const runner = stub({ "tech-note.md": techNote("fix") });
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(steps(runner)).toEqual(["architect", "qa-automation", "developer/web", "reviewer-a/web", "qa-exploratory/web"]);
    expect(runner.runs[2]!.inputs).toEqual(["asks/ASK-1/tech-note.md", "asks/ASK-1/journeys.md"]);
  });

  it("uses the project's model overrides", async () => {
    const config = store.loadConfig();
    writeFileSync(join(root, ".agentic/config.json"), JSON.stringify({ ...config, models: { developer: "opus" } }));
    const runner = stub({ "tech-note.md": techNote("fix") });
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(runner.runs[2]).toMatchObject({ role: "developer", model: "opus" });
  });
});

describe("blocking and resuming", () => {
  it("blocks one client when its deliverable is for another client, and carries on with the rest", async () => {
    const runner = stub({
      "tech-note.md": techNote("change", "[web, android]"),
      "web/implementation-detail.md": () => doc("client: android\nsteps: 2"),
    });
    const { meta, stopped } = await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(stopped.web).toMatch(/blocked at analysis: .*expected "web"/);
    expect(meta.clients.web).toMatchObject({ stage: "analysis", blocked: true });
    // Android is finished, but parity waits for web.
    expect(meta.clients.android?.stage).toBe("parity");
    expect(stopped.android).toBe("waiting at parity for the other clients");
  });

  it("blocks when the Developer reports blocked, and resumes with run once fixed", async () => {
    let blocked = true;
    const runner = stub({
      "tech-note.md": techNote("fix"),
      "dev/round-1.md": (run) =>
        doc(`client: ${run.client}\nround: 1\nstatus: ${blocked ? "blocked" : "done"}\nblockers: [API key missing]`),
    });
    const first = await newAsk(store, runner, "x", { journeys: passing, commit: false });
    expect(first.stopped.web).toMatch(/Developer is blocked: API key missing/);

    blocked = false;
    const second = await runAsk(store, runner, "ASK-1", { journeys: passing, commit: false });
    expect(second.meta.clients.web).toMatchObject({ stage: "done", round: 1, blocked: false });
    expect(steps(runner)).toEqual(["architect", "qa-automation", "developer/web", "developer/web", "reviewer-a/web", "qa-exploratory/web"]);
  });

  it("re-runs intake when it was blocked", async () => {
    let written = false;
    const runner = stub({ "tech-note.md": () => (written ? techNote("fix")() : undefined) });
    await newAsk(store, runner, "x", { journeys: passing, commit: false });
    written = true;
    const { meta } = await runAsk(store, runner, "ASK-1", { journeys: passing, commit: false, stopAfter: "intake" });
    expect(meta.track).toBe("fix");
  });
});

describe("git", () => {
  it("commits each stage, including the client's code after implementation", async () => {
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
    git("init", "-q");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    const runner = stub({
      "tech-note.md": techNote("fix"),
      "dev/round-1.md": (run) => {
        mkdirSync(join(root, "web"), { recursive: true });
        writeFileSync(join(root, "web/app.js"), "// changed");
        return doc(`client: ${run.client}\nround: 1\nstatus: done\nfilesChanged: [web/app.js]`);
      },
    });

    await newAsk(store, runner, "x", { journeys: passing, commit: true });

    expect(git("log", "--format=%s").split("\n")).toEqual([
      "ASK-1: history",
      "ASK-1: qa round 1 exploratory (web)",
      "ASK-1: review round 1 by reviewer-a (web)",
      "ASK-1: implementation round 1 (web)",
      "ASK-1: journeys",
      "ASK-1: intake",
    ]);
    expect(git("show", "--name-only", "--format=", "HEAD~3")).toContain("web/app.js");
    // The journeys stage commits the shared contracts and journeys with its deliverable.
    expect(git("show", "--name-only", "--format=", "HEAD~4")).toContain("journeys/stub.test.ts");
    // The whole history is committed: nothing is left behind in the ask folder.
    expect(git("status", "--porcelain", "--", "asks/ASK-1")).toBe("");
    expect(store.loadEvents("ASK-1").map((e) => e.type)).not.toContain("commit.created");
  });

  it("reports files no stage committed", async () => {
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
    git("init", "-q");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    const runner = stub({
      "tech-note.md": techNote("fix"),
      "dev/round-1.md": (run) => {
        // Outside the Developer's commit paths, as a QA fixture in journeys/ was.
        writeFileSync(join(root, "stray.json"), "{}");
        return doc(`client: ${run.client}\nround: 1\nstatus: done\nfilesChanged: []`);
      },
    });

    git("add", "-A");
    git("commit", "-qm", "project");

    const { leftovers } = await newAsk(store, runner, "x", { journeys: passing, commit: true });

    expect(leftovers).toEqual(["stray.json"]);
  });
});

describe("status", () => {
  it("summarises asks and shows one ask's history", async () => {
    expect(summary(store)).toMatch(/No asks yet/);
    await newAsk(store, stub(), "Share a list by link", { journeys: passing, commit: false, stopAfter: "intake" });

    expect(summary(store)).toContain("ASK-1   full   Stub ask");
    expect(summary(store)).toContain("web: design · android: design");
    const d = detail(store, "ASK-1");
    expect(d).toContain("intake started (architect, opus)");
    expect(d).toContain("track set to full by architect");
    expect(d).toContain("1,200 tokens");
  });
});

describe("loadInstructions", () => {
  it("layers core, client, project and project-client rules in that order", () => {
    mkdirSync(join(root, ".agentic/roles/web"), { recursive: true });
    writeFileSync(join(root, ".agentic/roles/designer.md"), "Project rule");
    writeFileSync(join(root, ".agentic/roles/web/designer.md"), "Web project rule");

    const text = loadInstructions(root, "designer", "web");
    const order = ["# Role: Designer", "Platform notes: web", "Project rule", "Web project rule"].map((s) => text.indexOf(s));
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("fails for a role the toolkit has no instructions for", () => {
    expect(() => loadInstructions(root, "utility")).toThrow(/no instructions for role "utility"/);
  });
});

describe("allowed tools", () => {
  const config = (extra?: string[]) =>
    ProjectConfig.parse({ toolkitVersion: "0.1.0", name: "demo", clients: { web: { path: "web", ...(extra && { allowedTools: extra }) } } });

  it("gives a client's roles the plugin's commands plus the project's, without duplicates", () => {
    const tools = allowedToolsFor(config(["Bash(make *)", "Bash(bunx *)"]), "web");
    expect(tools).toContain("Bash(bunx *)");
    expect(tools).toContain("Bash(make *)");
    expect(tools.filter((t) => t === "Bash(bunx *)")).toHaveLength(1);
  });

  it("gives a role for the whole ask (the journeys stage) every client's commands", () => {
    const both = ProjectConfig.parse({ toolkitVersion: "0.1.0", name: "demo", clients: { web: { path: "web" }, android: { path: "android", allowedTools: ["Bash(make *)"] } } });
    const tools = allowedToolsFor(both);
    expect(tools).toContain("Bash(bunx *)"); // web's
    expect(tools).toContain("Bash(android/gradlew *)"); // android's
    expect(tools).toContain("Bash(make *)"); // the project's, for android
  });

  it("lets every role read installed skills' reference files, and only read them", () => {
    expect(skillReading(undefined)).toEqual(["Read(~/.claude/plugins/**)", "Glob(~/.claude/plugins/**)", "Grep(~/.claude/plugins/**)"]);
    expect(skillReading("/cfg")).toEqual(["Read(//cfg/plugins/**)", "Glob(//cfg/plugins/**)", "Grep(//cfg/plugins/**)"]);
    expect(allowedToolsFor(config(), "web")).toEqual(expect.arrayContaining(skillReading()));
  });

  it("reaches every client role run", async () => {
    const runner = stub({ "tech-note.md": techNote("change") });
    await newAsk(store, runner, "Share a list by link", { journeys: passing, commit: false });
    expect(runner.runs.some((r) => r.role === "developer" && r.client === "web")).toBe(true);
    for (const run of runner.runs) {
      expect(run.allowedTools).toEqual(expect.arrayContaining(skillReading()));
      expect(run.allowedTools).toContain("Bash(bun *)"); // client roles, and the journeys stage (all clients)
    }
    // ...and is recorded, so a refused command can be explained from the history.
    const started = store.loadEvents("ASK-1").filter((e) => e.type === "stage.started");
    expect(started.find((e) => e.role === "developer")).toMatchObject({ allowedTools: expect.arrayContaining(["Bash(bun *)"]) });
    expect(started.find((e) => e.role === "qa-automation")).toMatchObject({ allowedTools: expect.arrayContaining(["Bash(bun *)"]) });
  });

  it("passes each rule as its own --allowedTools argument", () => {
    expect(allowedToolsArgs({ allowedTools: ["Bash(bunx *)", "Bash(node *)"] })).toEqual([
      "--allowedTools",
      "Bash(bunx *)",
      "--allowedTools",
      "Bash(node *)",
    ]);
  });
});

describe("design mockups", () => {
  const design = (mockups: string) => (run: RoleRun) => {
    mkdirSync(join(root, "asks/ASK-1/web/design"), { recursive: true });
    writeFileSync(join(root, "asks/ASK-1/web/design/share.html"), "<html></html>");
    return doc(`client: ${run.client}\napproved: true\nmockups: ${mockups}`);
  };

  it("lists the mockups as deliverables of the design stage", async () => {
    await newAsk(store, stub({ "tech-note.md": techNote("full"), "design/design.md": design('["share.html"]') }), "x", {
      commit: false,
      stopAfter: "design",
    });
    const done = store.loadEvents("ASK-1").find((e) => e.type === "stage.completed" && e.stage === "design");
    expect(done).toMatchObject({ deliverables: ["web/design/design.md", "web/design/share.html"] });
  });

  it("blocks a design that lists a mockup it didn't write", async () => {
    const { stopped } = await newAsk(store, stub({ "tech-note.md": techNote("full"), "design/design.md": design('["gone.html"]') }), "x", {
      commit: false,
    });
    expect(stopped.web).toMatch(/mockups that don't exist: asks\/ASK-1\/web\/design\/gone.html/);
  });

  // The user left the Designer's session before approving: the design is there, unapproved.
  const unapproved = (run: RoleRun) => {
    mkdirSync(join(root, "asks/ASK-1/web/design"), { recursive: true });
    writeFileSync(join(root, "asks/ASK-1/web/design/share.html"), "<html></html>");
    return doc(`client: ${run.client}\napproved: false\nmockups: ["share.html"]`);
  };

  it("reopens the Designer on the unapproved design, to carry on from it", async () => {
    const first = await newAsk(store, stub({ "tech-note.md": techNote("full"), "design/design.md": unapproved }), "x", { commit: false });
    expect(first.stopped.web).toMatch(/blocked at design/);

    const runner = stub({ "design/design.md": design('["share.html"]') });
    await runAsk(store, runner, "ASK-1", { commit: false, stopAfter: "design" });
    const designer = runner.runs.find((r) => r.role === "designer")!;
    expect(designer.inputs).toContain("asks/ASK-1/web/design/design.md");
    expect(designer.task).toContain("ended before they approved the design");
    expect(store.loadAsk("ASK-1").clients.web!.stage).toBe("journeys");
  });

  it("tells the runner when an interactive role is done: its deliverable approved, written in this session", async () => {
    const seen: boolean[] = [];
    const doc = join(root, "asks/ASK-1/web/design/design.md");
    const runner = stub({
      "tech-note.md": techNote("full"),
      "design/design.md": (run) => {
        seen.push(run.finished!()); // nothing written yet
        mkdirSync(join(root, "asks/ASK-1/web/design"), { recursive: true });
        writeFileSync(join(root, "asks/ASK-1/web/design/share.html"), "<html></html>");
        writeFileSync(doc, `---\nclient: web\napproved: false\nmockups: ["share.html"]\n---\n`);
        seen.push(run.finished!()); // a draft
        writeFileSync(doc, `---\nclient: web\napproved: true\nmockups: ["share.html"]\n---\n`);
        seen.push(run.finished!()); // approved
        return readFileSync(doc, "utf8");
      },
    });
    await newAsk(store, runner, "x", { commit: false, stopAfter: "design" });
    expect(seen).toEqual([false, false, true]);
    // Headless roles have no such check.
    expect(runner.runs.find((r) => !r.interactive)?.finished).toBeUndefined();
  });

  it("approves a design from the command line, so the ask carries on", async () => {
    await newAsk(store, stub({ "tech-note.md": techNote("full"), "design/design.md": unapproved }), "x", { commit: false });
    expect(designAwaitsApproval(store, "ASK-1", "web")).toBe(true);

    const meta = approveDesign(store, "ASK-1", "web", { commit: false });
    expect(meta.clients.web).toMatchObject({ stage: "journeys", blocked: false });
    expect(readFileSync(join(root, "asks/ASK-1/web/design/design.md"), "utf8")).toMatch(/^approved: true$/m);
    expect(store.loadEvents("ASK-1").at(-1)).toMatchObject({ type: "stage.completed", stage: "design", client: "web", deliverables: ["web/design/design.md", "web/design/share.html"] });
    // Not again: the design stage is done.
    expect(() => approveDesign(store, "ASK-1", "web", { commit: false })).toThrow(/isn't waiting for a design approval/);
  });

  it("refuses to approve a design that doesn't check out, and leaves it as it was", async () => {
    const broken = (run: RoleRun) => doc(`client: ${run.client}\napproved: false\nmockups: ["gone.html"]`);
    await newAsk(store, stub({ "tech-note.md": techNote("full"), "design/design.md": broken }), "x", { commit: false });
    expect(() => approveDesign(store, "ASK-1", "web", { commit: false })).toThrow(/mockups that don't exist/);
    expect(readFileSync(join(root, "asks/ASK-1/web/design/design.md"), "utf8")).toMatch(/^approved: false$/m);
    expect(store.loadAsk("ASK-1").clients.web!.stage).toBe("design");
  });
});

describe("interactive usage", () => {
  it("finds a session's transcript the way Claude Code names it", () => {
    expect(transcriptPath("/Users/me/my.app", "abc", "/cfg")).toBe("/cfg/projects/-Users-me-my-app/abc.jsonl");
  });

  it("reads the last cost-state of a transcript, summed over models", () => {
    const file = join(root, "session.jsonl");
    const state = (cost: number, out: number) =>
      JSON.stringify({
        type: "cost-state",
        totalCostUSD: cost,
        modelUsage: {
          "claude-opus-5-5": { inputTokens: 14, outputTokens: out, cacheReadInputTokens: 299940, cacheCreationInputTokens: 28814 },
          "claude-haiku-5-5": { inputTokens: 1567, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
        },
      });
    writeFileSync(file, [JSON.stringify({ type: "user" }), state(0.1, 10), state(0.431, 7013), '{"type":"cost-state", torn'].join("\n"));
    expect(readSessionUsage(file)).toEqual({ inputTokens: 1581, outputTokens: 7033, cacheReadTokens: 299940, cacheWriteTokens: 28814, costUsd: 0.431 });
    expect(readSessionUsage(join(root, "missing.jsonl"))).toBeUndefined();
  });
});

describe("helpers", () => {
  it("parses a deliverable header", () => {
    const { header, body } = parseDeliverable(doc("title: T\ntrack: fix\nclients: [web, ios]"), TechNoteHeader);
    expect(header).toEqual({ title: "T", track: "fix", clients: ["web", "ios"] });
    expect(body).toContain("# Doc");
  });

  it("says a header with unquoted text is not valid YAML", () => {
    // What a real Developer wrote: a flow list item starting with a backtick.
    const text = doc("client: web\nround: 1\nstatus: blocked\nfilesChanged: []\nblockers: [`npm install` was refused]");
    expect(() => parseDeliverable(text, DevReportHeader)).toThrow(/not valid YAML \(put text values in double quotes\)/);
  });

  it("parses the templates' block lists of quoted items", () => {
    const text = doc('client: web\nround: 1\nstatus: blocked\nfilesChanged:\n  - "web/a.ts"\nblockers:\n  - "`npm install` was refused: no approval"');
    expect(parseDeliverable(text, DevReportHeader).header).toMatchObject({
      filesChanged: ["web/a.ts"],
      blockers: ["`npm install` was refused: no approval"],
    });
  });

  it("reads usage from claude -p JSON output", () => {
    expect(readUsage('{"result":"ok","usage":{"input_tokens":10,"output_tokens":5}}')).toEqual({ inputTokens: 10, outputTokens: 5 });
    // Shape of a real `claude -p --output-format json` result (Claude Code 2.1).
    const real = '{"total_cost_usd":0.0057,"usage":{"input_tokens":2,"output_tokens":4,"cache_creation_input_tokens":28631,"cache_read_input_tokens":0}}';
    expect(readUsage(real)).toEqual({ inputTokens: 2, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 28631, costUsd: 0.0057 });
    expect(readUsage("not json")).toBeUndefined();
  });

  it("recognises Claude Code's usage-limit reply", () => {
    const message = "You've hit your 5-hour limit · resets 8:10pm (Europe/Lisbon)";
    expect(readUsageLimit(JSON.stringify({ is_error: true, result: message }))).toBe(message);
    expect(readUsageLimit(JSON.stringify({ is_error: true, result: "Something else broke" }))).toBeUndefined();
    // Shape of the synthetic reply in a real transcript (Claude Code 2.1).
    const transcript = join(root, "t.jsonl");
    writeFileSync(
      transcript,
      ['{"type":"user","message":{"content":"hi"}}', JSON.stringify({ type: "assistant", apiError: "usage_limit_reached", error: "rate_limit", isApiErrorMessage: true, message: { model: "<synthetic>", content: [{ type: "text", text: message }] } }), ""].join("\n"),
    );
    expect(readUsageLimit("", transcript)).toBe(message);
    expect(readUsageLimit("", join(root, "missing.jsonl"))).toBeUndefined();
  });
});

describe("usage limit", () => {
  /** Like the stub, but the given role hits the usage limit (once) instead of working. */
  class LimitedRunner extends StubRunner {
    constructor(private limitedRole: string) {
      super((run, out) => (out.endsWith("tech-note.md") ? techNote("change")() : defaultContent(run, out)));
    }
    override async run(run: RoleRun): Promise<RunResult> {
      if (run.role !== this.limitedRole) return super.run(run);
      this.limitedRole = "";
      this.runs.push(run);
      return { exitCode: 1, usageLimit: "You've hit your 5-hour limit · resets 8:10pm" };
    }
  }

  it("pauses the whole run without blocking, and resumes where it stopped", async () => {
    const runner = new LimitedRunner("qa-automation");
    const first = await newAsk(store, runner, "x", { journeys: passing, commit: false });

    // Nothing runs after the limit: every role would fail the same way.
    expect(steps(runner)).toEqual(["architect", "qa-automation"]);
    expect(first.stopped.web).toBe("paused: usage limit: You've hit your 5-hour limit · resets 8:10pm");
    expect(first.meta.clients.web!.blocked).toBe(false);
    expect(store.loadEvents("ASK-1").at(-1)).toMatchObject({ type: "stage.failed", role: "qa-automation", error: "usage limit: You've hit your 5-hour limit · resets 8:10pm" });

    const second = await runAsk(store, runner, "ASK-1", { journeys: passing, commit: false });
    expect(steps(runner).slice(2, 3)).toEqual(["qa-automation"]);
    expect(second.meta.clients.web!.stage).toBe("done");
  });
});
