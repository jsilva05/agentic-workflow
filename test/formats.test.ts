import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  AgenticEvent,
  AskMeta,
  DesignHeader,
  DevReportHeader,
  ImplementationDetailHeader,
  ProjectConfig,
  QaHeader,
  ReviewHeader,
  TechNoteHeader,
  askPaths,
  nextAskId,
  parseDeliverable,
  parseEventsJsonl,
  serializeEvent,
} from "../src/formats/index.js";

const sample = join(import.meta.dirname, "..", "examples", "sample-project");
const read = (p: string) => readFileSync(p, "utf8");

describe("ProjectConfig", () => {
  it("parses the sample config and fills defaults", () => {
    const config = ProjectConfig.parse(JSON.parse(read(join(sample, ".agentic", "config.json"))));
    expect(Object.keys(config.clients)).toEqual(["web", "android"]);
    expect(config.models["reviewer-a"]).toBe("opus");
    expect(config.loops.maxRounds).toBe(3);
  });

  it("rejects a project with no clients", () => {
    expect(() => ProjectConfig.parse({ toolkitVersion: "0.1.0", name: "x", clients: {} })).toThrow();
  });

  it("rejects an unknown model", () => {
    expect(() =>
      ProjectConfig.parse({ toolkitVersion: "0.1.0", name: "x", clients: { web: { path: "web" } }, models: { developer: "gpt-5" } }),
    ).toThrow();
  });

  it("accepts a full model id", () => {
    const c = ProjectConfig.parse({ toolkitVersion: "0.1.0", name: "x", clients: { web: { path: "web" } }, models: { architect: "claude-opus-5-5" } });
    expect(c.models.architect).toBe("claude-opus-5-5");
  });
});

describe("AskMeta", () => {
  it("parses the sample ask", () => {
    const ask = AskMeta.parse(JSON.parse(read(askPaths(sample, "ASK-1").meta)));
    expect(ask.clients.web).toMatchObject({ round: 3, firstRound: 3 });
  });
});

describe("events", () => {
  it("parses the sample events.jsonl", () => {
    const events = parseEventsJsonl(read(askPaths(sample, "ASK-1").events));
    expect(events).toHaveLength(49);
    expect(events.at(-1)?.type).toBe("stage.started");
  });

  it("lists only deliverables that exist in the sample, each with a valid header", () => {
    const dir = askPaths(sample, "ASK-1").dir;
    const schemaFor = (p: string) =>
      p === "tech-note.md" ? TechNoteHeader
      : p.endsWith("design/design.md") ? DesignHeader
      : p.endsWith("implementation-detail.md") ? ImplementationDetailHeader
      : p.includes("/dev/") ? DevReportHeader
      : p.includes("/reviews/") ? ReviewHeader
      : p.includes("/qa/") ? QaHeader
      : undefined;
    const listed = parseEventsJsonl(read(askPaths(sample, "ASK-1").events)).flatMap((e) => (e.type === "stage.completed" ? e.deliverables : []));
    expect(listed.length).toBeGreaterThan(10);
    for (const p of listed) {
      const schema = schemaFor(p);
      const text = read(join(dir, p));
      if (schema) expect(() => parseDeliverable(text, schema), p).not.toThrow();
    }
  });

  it("reports the line of a bad event", () => {
    const bad = '{"ts":"2026-12-16T09:00:00.000Z","askId":"ASK-1","type":"ask.completed"}\n{"ts":"nope","askId":"ASK-1","type":"ask.completed"}';
    expect(() => parseEventsJsonl(bad)).toThrow(/line 2/);
  });

  it("round-trips through serializeEvent", () => {
    const e: AgenticEvent = { ts: "2026-12-16T09:00:00.000Z", askId: "ASK-3", type: "ask.completed" };
    expect(parseEventsJsonl(serializeEvent(e))).toEqual([e]);
  });
});

describe("paths and ids", () => {
  it("builds deliverable paths per client and round", () => {
    const p = askPaths("/proj", "ASK-7");
    expect(p.techNote).toBe("/proj/asks/ASK-7/tech-note.md");
    expect(p.client("ios").review(2, "reviewer-a")).toBe("/proj/asks/ASK-7/ios/reviews/round-2-reviewer-a.md");
  });

  it("picks the next ask id", () => {
    expect(nextAskId([])).toBe("ASK-1");
    expect(nextAskId(["ASK-2", "ASK-10", "notes"])).toBe("ASK-11");
  });
});
