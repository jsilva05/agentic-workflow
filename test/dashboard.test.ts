import { execFileSync } from "node:child_process";
import { PassingJourneyRunner } from "../src/pipeline/journeys.js";
const passing = new PassingJourneyRunner();
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { initProject } from "../src/commands/init.js";
import { askView, pairRuns, projectView } from "../src/commands/dashboard.js";
import { createDashboardServer } from "../src/commands/dashboard-server.js";
import { newAsk } from "../src/commands/new.js";
import { renderMarkdown, splitHeader } from "../src/markdown.js";
import { StubRunner } from "../src/runner/stub.js";
import { ProjectStore } from "../src/store.js";
import { loadToolkit } from "../src/toolkit.js";

const sample = new ProjectStore(join(import.meta.dirname, "..", "examples", "sample-project"));

describe("dashboard views", () => {
  it("pairs each started stage with what ended it", () => {
    const runs = pairRuns(sample.loadEvents("ASK-1"));
    expect(runs).toHaveLength(20);
    expect(runs.find((r) => r.status === "failed")).toMatchObject({ stage: "implementation", client: "android", error: expect.stringMatching(/ANDROID_HOME/) });
    expect(runs.filter((r) => r.status === "open")).toEqual([expect.objectContaining({ stage: "review", role: "reviewer-a", client: "android" })]);
    expect(runs.filter((r) => r.role === "developer" && r.client === "web").map((r) => [r.iteration, r.round])).toEqual([[1, 1], [1, 2], [2, 3]]);
  });

  it("summarises an ask: status, rounds with each report's verdict, usage", () => {
    const v = askView(sample, "ASK-1");
    expect(v.summary).toMatchObject({ status: "running", iteration: 2, track: "full" });
    expect(v.rounds).toHaveLength(5);
    expect(v.rounds[0]).toMatchObject({ client: "web", loop: "review", round: 1, verdict: "changes_requested", blockingFindings: 2 });
    expect(v.rounds[0]!.reports.map((r) => [r.role, r.verdict])).toEqual([["reviewer-a", "fail"], ["reviewer-b", "pass"]]);
    expect(v.usage.total.costUsd).toBeCloseTo(v.summary.costUsd);
    expect(v.usage.byIteration.map((x) => x.iteration)).toEqual([1, 2]);
    expect(v.files).toContain("web/design/share-dialog.html");
    expect(v.files).not.toContain("events.jsonl");
  });

  it("lists the project's asks", () => {
    expect(projectView(sample)).toMatchObject({ name: "sample-app", clients: ["web", "android"], asks: [{ id: "ASK-1" }] });
  });

  it("links each stage to the commit the orchestrator made right after it", async () => {
    const root = mkdtempSync(join(tmpdir(), "agentic-dash-"));
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" });
    git("init", "-q");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    initProject(root, { name: "demo", clients: { web: "web" } }, loadToolkit());
    const store = new ProjectStore(root);
    await newAsk(store, new StubRunner(), "x", { journeys: passing, commit: true, stopAfter: "intake" });

    const v = askView(store, "ASK-1");
    expect(v.commits.map((c) => c.message)).toContain("ASK-1: intake");
    expect(v.runs[0]!.commit?.message).toBe("ASK-1: intake");
  });

  it("never reads outside the ask's folder", () => {
    expect(() => sample.readAskFile("ASK-1", "../../.agentic/config.json")).toThrow(/has no file/);
    expect(sample.readAskFile("ASK-1", "decisions.md").toString()).toContain("# ASK-1 decisions");
  });
});

describe("markdown", () => {
  it("escapes HTML, so a deliverable can't inject markup", () => {
    expect(renderMarkdown('<img src=x onerror="alert(1)">')).toBe("<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>");
    expect(renderMarkdown("[x](javascript:alert(1))")).not.toContain("javascript:alert(1)\"");
  });

  it("renders what the templates use", () => {
    const html = renderMarkdown("## Steps\n1. **One** `a`\n   - nested\n2. Two\n\n- [x] done\n- [ ] todo\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```\ncode <b>\n```");
    expect(html).toContain("<h2>Steps</h2>");
    expect(html).toContain("<ol><li><strong>One</strong> <code>a</code><ul><li>nested</li></ul></li><li>Two</li></ol>");
    expect(html).toContain('<li class="task"><input type="checkbox" disabled checked> done</li>');
    expect(html).toContain("<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>");
    expect(html).toContain("<pre><code>code &lt;b&gt;</code></pre>");
  });

  it("turns links to other files of the ask into in-page links", () => {
    expect(renderMarkdown("[mockup](share-dialog.html)", "web/design")).toContain('data-file="web/design/share-dialog.html"');
    expect(renderMarkdown("[design](../design/design.md)", "web/dev")).toContain('data-file="web/design/design.md"');
    expect(renderMarkdown("[site](https://example.com)")).toContain('target="_blank"');
  });

  it("splits off the YAML header", () => {
    expect(splitHeader("---\nclient: web\n---\n\n# T\n")).toEqual({ header: "client: web", body: "\n# T\n" });
    expect(splitHeader("# No header")).toEqual({ body: "# No header" });
  });
});

describe("dashboard server", () => {
  const server = createDashboardServer(sample);
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  it("serves the page and the JSON views", async () => {
    expect(await (await fetch(base)).text()).toContain("<title>");
    expect(await (await fetch(`${base}/api/project`)).json()).toMatchObject({ name: "sample-app" });
    expect(await (await fetch(`${base}/api/asks/ASK-1`)).json()).toMatchObject({ summary: { id: "ASK-1" } });
  });

  it("renders Markdown deliverables and keeps their header apart", async () => {
    const f = await (await fetch(`${base}/api/asks/ASK-1/file?path=web/reviews/round-1-reviewer-a.md`)).json();
    expect(f).toMatchObject({ kind: "markdown", header: expect.stringContaining("verdict: changes_requested") });
    expect(f.html).toContain("<h2>Blocking</h2>");
  });

  it("serves mockups sandboxed", async () => {
    const r = await fetch(`${base}/api/asks/ASK-1/raw?path=web/design/share-dialog.html`);
    expect(r.headers.get("content-security-policy")).toBe("sandbox allow-scripts");
    expect(r.headers.get("content-type")).toMatch(/text\/html/);
  });

  it("is read-only and stays inside the ask's folder", async () => {
    expect((await fetch(`${base}/api/project`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${base}/api/asks/ASK-1/raw?path=../../.agentic/config.json`)).status).toBe(404);
    expect((await fetch(`${base}/api/asks/ASK-1/raw/%2E%2E/%2E%2E/.agentic/config.json`)).status).toBe(404);
  });

  it("serves files at path URLs, so a mockup's relative links reach its siblings", async () => {
    const r = await fetch(`${base}/api/asks/ASK-1/raw/web/design/share-dialog.html`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe("sandbox allow-scripts");
    // What the browser requests for <a href="design.md"> inside that mockup.
    const sibling = new URL("design.md", r.url);
    expect(sibling.pathname).toBe("/api/asks/ASK-1/raw/web/design/design.md");
    expect(await (await fetch(sibling)).text()).toContain("# Design: share a list by link (web)");
  });

  it("in the viewer, hands a mockup's links to the page instead of navigating the frame", async () => {
    const embedded = await (await fetch(`${base}/api/asks/ASK-1/raw/web/design/share-dialog.html?embed`)).text();
    expect(embedded).toContain("parent.postMessage({mockupLink:");
    expect(embedded.indexOf("mockupLink")).toBeLessThan(embedded.lastIndexOf("</body>"));
    // Arrow keys pressed inside a mockup reach the dashboard, which pages through the designs.
    expect(embedded).toContain("parent.postMessage({mockupKey:e.key}");
    // And reports its content size, for fitting a tall mockup to the window.
    expect(embedded).toContain("parent.postMessage({mockupSize:");
    // "Raw" (no ?embed) serves the file exactly as the Designer wrote it.
    const raw = await (await fetch(`${base}/api/asks/ASK-1/raw/web/design/share-dialog.html`)).text();
    expect(raw).not.toContain("mockupLink");
    expect((await fetch(`${base}/api/asks/nope`)).status).toBe(404);
  });
});

describe("dashboard auto-start", () => {
  it("starts this project's dashboard once, opens it, and reuses it after that", async () => {
    const { ensureDashboard } = await import("../src/commands/dashboard-launch.js");
    const opened: string[] = [];
    const pids: number[] = [];
    try {
      const url = await ensureDashboard(sample.root, "#ASK-1", { open: (u) => opened.push(u), onStart: (p) => pids.push(p) });
      expect(url).toMatch(/^http:\/\/localhost:\d+\/#ASK-1$/);
      expect(opened).toEqual([url!]);
      const body = (await (await fetch(url!.replace("/#ASK-1", "/api/project"))).json()) as { root: string };
      expect(body.root).toBe(sample.root);

      // A second run finds it and doesn't open another window.
      const again = await ensureDashboard(sample.root, "#ASK-1", { open: (u) => opened.push(u), onStart: (p) => pids.push(p) });
      expect(again).toBe(url);
      expect(opened).toHaveLength(1);
      expect(pids).toHaveLength(1);
    } finally {
      for (const pid of pids) process.kill(pid);
    }
  }, 15_000);
});

describe("the Designer and the dashboard", () => {
  it("tells the Designer where the user sees the mockups", async () => {
    const root = mkdtempSync(join(tmpdir(), "agentic-dash-designer-"));
    initProject(root, { name: "demo", clients: { web: "web" } }, loadToolkit());
    const store = new ProjectStore(root);
    const runner = new StubRunner();
    await newAsk(store, runner, "x", { commit: false, stopAfter: "design", dashboardUrl: "http://localhost:4318/" });
    const designer = runner.runs.find((r) => r.role === "designer")!;
    expect(designer.task).toContain("http://localhost:4318/#ASK-1 (Designs tab, web; your design document is in the Documents tab)");
  });
});

// The page itself, in a real browser: every tab renders, and nothing throws. (A refactor once
// deleted four tabs' code and no test noticed, since none loaded the page.)
describe("dashboard page in Chromium", () => {
  const server = createDashboardServer(sample);
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  it("renders every tab and the designs viewer without errors", async () => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${base}/#ASK-1`);
      await page.waitForSelector(".tabs button");
      const tabs = await page.$$eval(".tabs button", (bs) => bs.map((b) => (b as HTMLElement).dataset.tab!));
      expect(tabs).toEqual(["timeline", "documents", "designs", "rounds", "usage", "files"]);
      for (const tab of tabs) {
        await page.click(`[data-tab="${tab}"]`);
        const html = await page.$eval("#tab", (el) => el.innerHTML);
        expect({ tab, empty: html.trim() === "" }).toEqual({ tab, empty: false });
      }
      // Documents: the roles' documents in pipeline order, the first one open, arrows move between them.
      await page.click('[data-tab="documents"]');
      await page.waitForFunction(() => document.querySelector(".docs .doc-body")?.textContent !== "Loading…");
      expect(await page.$eval(".docs .list button.sel", (b) => b.textContent)).toBe("Tech note");
      await page.keyboard.press("ArrowRight");
      expect(await page.$eval(".docs .list button.sel", (b) => b.textContent)).toBe("Decisions");
      // The designs index opens the full-window viewer, and Esc closes it.
      await page.click('[data-tab="designs"]');
      await page.click("[data-design-open]");
      await page.waitForSelector(".focus iframe");
      await page.keyboard.press("Escape");
      expect(await page.$(".focus")).toBeNull();
      // A file opens in the side panel.
      await page.click('[data-tab="files"]');
      await page.click(".tree [data-file]");
      await page.waitForSelector(".viewer .body");
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 30_000);
});
