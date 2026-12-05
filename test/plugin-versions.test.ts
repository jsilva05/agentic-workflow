import { describe, expect, it } from "bun:test";
import { compareVersions, versionProblems } from "../scripts/check-plugin-versions.js";

describe("plugin version check", () => {
  it("compares versions numerically", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBe(1);
    expect(compareVersions("0.2.0", "0.10.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  });

  it("flags a changed plugin whose version didn't go up", () => {
    const problems = versionProblems(["plugins/android/skills/reflex-android/SKILL.md", "src/cli.ts"], {
      android: { before: "0.1.3", after: "0.1.3" },
      web: { before: "0.1.0", after: "0.1.0" },
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("plugins/android changed but its version is still 0.1.3");
  });

  it("accepts a bump, a new plugin, and untouched plugins", () => {
    expect(
      versionProblems(["plugins/android/roles/developer.md", "plugins/new/roles/x.md"], {
        android: { before: "0.1.3", after: "0.1.4" },
        new: { after: "0.1.0" },
        web: { before: "0.1.0", after: "0.1.0" },
      }),
    ).toEqual([]);
  });

  it("flags a version that went down", () => {
    expect(versionProblems(["plugins/core/roles/architect.md"], { core: { before: "0.2.0", after: "0.1.9" } })).toHaveLength(1);
  });
});
