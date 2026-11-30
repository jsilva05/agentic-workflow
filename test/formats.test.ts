import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AgenticEvent,
  AskMeta,
  ProjectConfig,
  askPaths,
  nextAskId,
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
    expect(ask.clients.web?.round).toBe(2);
  });
});

describe("events", () => {
  it("parses the sample events.jsonl", () => {
    const events = parseEventsJsonl(read(askPaths(sample, "ASK-1").events));
    expect(events).toHaveLength(8);
    expect(events.at(-1)?.type).toBe("loop.round");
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
