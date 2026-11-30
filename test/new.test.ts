import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { initProject } from "../src/commands/init.js";
import { newAsk } from "../src/commands/new.js";
import { detail, summary } from "../src/commands/status.js";
import { TechNoteHeader, parseDeliverable } from "../src/formats/index.js";
import { loadInstructions } from "../src/roles.js";
import { readUsage } from "../src/runner/claude.js";
import { StubRunner, defaultContent } from "../src/runner/stub.js";
import { ProjectStore } from "../src/store.js";
import { loadToolkit } from "../src/toolkit.js";

let root: string;
let store: ProjectStore;
const fixedNow = () => new Date("2026-12-16T09:00:00.000Z");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agentic-new-"));
  initProject(root, { name: "demo", clients: { web: "web", android: "android" } }, loadToolkit());
  store = new ProjectStore(root, fixedNow);
});

const techNote = (header: string) => `---\n${header}\n---\n\n# Note\n`;

describe("newAsk", () => {
  it("runs the Architect interactively with only the overview as input", async () => {
    const runner = new StubRunner();
    await newAsk(store, runner, "Share a list by link", { commit: false });

    const run = runner.runs[0]!;
    expect(run).toMatchObject({ role: "architect", model: "opus", interactive: true, cwd: root });
    expect(run.inputs).toEqual([".agentic/overview.md"]);
    expect(run.outputs).toEqual(["asks/ASK-1/tech-note.md", "asks/ASK-1/decisions.md"]);
    expect(run.task).toContain("Share a list by link");
    expect(run.task).toContain("Clients in this project: web, android.");
    expect(run.instructions).toContain("# Role: Architect");
  });

  it("takes title, track and clients from the tech note and moves to the track's next stage", async () => {
    const runner = new StubRunner((_, out) =>
      out.endsWith("tech-note.md") ? techNote("title: Share by link\ntrack: change\nclients: [web]") : "- decided\n",
    );
    const { ok, meta } = await newAsk(store, runner, "Share a list by link", { commit: false });

    expect(ok).toBe(true);
    expect(meta).toMatchObject({ id: "ASK-1", title: "Share by link", track: "change" });
    expect(meta.clients).toEqual({ web: { stage: "analysis", round: 0, blocked: false } });
    expect(store.loadEvents("ASK-1").map((e) => e.type)).toEqual(["ask.created", "stage.started", "track.set", "stage.completed"]);
  });

  it("numbers asks one after another", async () => {
    await newAsk(store, new StubRunner(), "first", { commit: false });
    const { meta } = await newAsk(store, new StubRunner(), "second", { commit: false });
    expect(meta.id).toBe("ASK-2");
  });

  it.each([
    ["no tech note", () => undefined, /did not write/],
    ["no header", () => "# just markdown", /missing YAML header/],
    ["bad track", () => techNote("title: X\ntrack: huge\nclients: [web]"), /track/],
    ["unknown client", () => techNote("title: X\ntrack: fix\nclients: [ios]"), /not in this project: ios/],
  ])("blocks the ask when the Architect leaves %s", async (_, content, error) => {
    const runner = new StubRunner((run, out) => (out.endsWith("tech-note.md") ? content() : defaultContent(run, out)));
    const { ok, meta, error: message } = await newAsk(store, runner, "x", { commit: false });

    expect(ok).toBe(false);
    expect(message).toMatch(error);
    expect(Object.values(meta.clients).every((c) => c.blocked && c.stage === "intake")).toBe(true);
    expect(store.loadEvents(meta.id).at(-1)?.type).toBe("stage.failed");
  });

  it("blocks the ask instead of crashing when Claude Code can't be started", async () => {
    const runner = { run: () => Promise.reject(new Error('"claude" not found')) };
    const { ok, meta, error } = await newAsk(store, runner, "x", { commit: false });
    expect(ok).toBe(false);
    expect(error).toMatch(/not found/);
    expect(meta.clients.web?.blocked).toBe(true);
  });

  it("commits the ask folder and logs the commit when the project is a git repo", async () => {
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
    git("init", "-q");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");

    await newAsk(store, new StubRunner(), "x", { commit: true });

    expect(git("log", "--format=%s")).toBe("ASK-1: intake (Stub ask)");
    expect(git("show", "--name-only", "--format=")).toContain("asks/ASK-1/tech-note.md");
    const commit = store.loadEvents("ASK-1").at(-1);
    expect(commit?.type === "commit.created" && commit.sha).toBe(git("rev-parse", "--short", "HEAD"));
  });
});

describe("status", () => {
  it("summarises asks and shows one ask's history", async () => {
    expect(summary(store)).toMatch(/No asks yet/);
    await newAsk(store, new StubRunner(), "Share a list by link", { commit: false });

    expect(summary(store)).toContain("ASK-1   full   Stub ask");
    expect(summary(store)).toContain("web: design · android: design");
    const d = detail(store, "ASK-1");
    expect(d).toContain("intake started (architect, opus)");
    expect(d).toContain("track set to full by architect");
    expect(d).toContain("1200 tokens");
  });
});

describe("loadInstructions", () => {
  it("layers project rules after the toolkit role, client rules last", () => {
    mkdirSync(join(root, ".agentic/roles/web"), { recursive: true });
    writeFileSync(join(root, ".agentic/roles/architect.md"), "Project rule");
    writeFileSync(join(root, ".agentic/roles/web/architect.md"), "Web rule");

    const text = loadInstructions(root, "architect", "web");
    expect(text.indexOf("# Role: Architect")).toBeLessThan(text.indexOf("Project rule"));
    expect(text.indexOf("Project rule")).toBeLessThan(text.indexOf("Web rule"));
  });

  it("fails for a role the toolkit has no instructions for", () => {
    expect(() => loadInstructions(root, "developer", "web")).toThrow(/no instructions for role "developer"/);
  });
});

describe("helpers", () => {
  it("parses a deliverable header", () => {
    const { header, body } = parseDeliverable(techNote("title: T\ntrack: fix\nclients: [web, ios]"), TechNoteHeader);
    expect(header).toEqual({ title: "T", track: "fix", clients: ["web", "ios"] });
    expect(body).toContain("# Note");
  });

  it("reads usage from claude -p JSON output", () => {
    expect(readUsage('{"result":"ok","usage":{"input_tokens":10,"output_tokens":5}}')).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(readUsage("not json")).toBeUndefined();
  });
});
