import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { initProject } from "../src/commands/init.js";
import { parseClientFlags } from "../src/commands/init-cli.js";
import { ProjectConfig } from "../src/formats/index.js";
import { loadToolkit } from "../src/toolkit.js";

const toolkit = loadToolkit();
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agentic-init-"));
});

describe("loadToolkit", () => {
  it("reads version, marketplace and clients from the package", () => {
    expect(toolkit.marketplaceName).toBe("agentic-workflow");
    expect(toolkit.marketplaceRepo).toBe("jsilva05/agentic-workflow");
    expect(toolkit.clients).toContain("web");
    expect(toolkit.clients).not.toContain("core");
  });
});

describe("initProject", () => {
  it("creates a valid config, overview, roles readme and asks folder", () => {
    const { files } = initProject(root, { name: "demo", clients: { web: "apps/web" } }, toolkit);

    const config = ProjectConfig.parse(readJson(join(root, ".agentic/config.json")));
    expect(config).toMatchObject({ name: "demo", toolkitVersion: toolkit.version, clients: { web: { path: "apps/web" } } });
    expect(existsSync(join(root, ".agentic/overview.md"))).toBe(true);
    expect(existsSync(join(root, ".agentic/roles/README.md"))).toBe(true);
    expect(existsSync(join(root, "asks/.gitkeep"))).toBe(true);
    expect(files.every((f) => f.action === "created")).toBe(true);
  });

  it("enables core + chosen clients and keeps existing settings", () => {
    mkdirSync(join(root, ".claude"));
    writeFileSync(
      join(root, ".claude/settings.json"),
      JSON.stringify({ permissions: { allow: ["Bash(npm test)"] }, enabledPlugins: { "other@elsewhere": true } }),
    );

    const { plugins } = initProject(root, { name: "demo", clients: { web: "web" } }, toolkit);

    // Only what init enabled gets installed, never plugins the project already had.
    expect(plugins).toEqual([
      "core@agentic-workflow",
      "web@agentic-workflow",
      "design@knowledge-work-plugins",
      "engineering@knowledge-work-plugins",
      "example-skills@anthropic-agent-skills",
    ]);
    const settings = readJson(join(root, ".claude/settings.json"));
    expect(settings.permissions).toEqual({ allow: ["Bash(npm test)"] });
    expect(settings.enabledPlugins).toEqual({
      "other@elsewhere": true,
      "core@agentic-workflow": true,
      "web@agentic-workflow": true,
      "design@knowledge-work-plugins": true,
      "engineering@knowledge-work-plugins": true,
      "example-skills@anthropic-agent-skills": true,
    });
    expect(settings.extraKnownMarketplaces).toEqual({
      "agentic-workflow": { source: { source: "github", repo: "jsilva05/agentic-workflow" } },
      "knowledge-work-plugins": { source: { source: "github", repo: "anthropics/knowledge-work-plugins" } },
      "anthropic-agent-skills": { source: { source: "github", repo: "anthropics/skills" } },
    });
  });

  it("can leave Anthropic's companion plugins out", () => {
    initProject(root, { name: "demo", clients: { web: "web" }, companions: false }, toolkit);
    const settings = readJson(join(root, ".claude/settings.json"));
    expect(Object.keys(settings.enabledPlugins)).toEqual(["core@agentic-workflow", "web@agentic-workflow"]);
    expect(Object.keys(settings.extraKnownMarketplaces)).toEqual(["agentic-workflow"]);
  });

  it("refuses to overwrite a config without force, and never overwrites the overview", () => {
    initProject(root, { name: "demo", clients: { web: "web" } }, toolkit);
    writeFileSync(join(root, ".agentic/overview.md"), "my notes");

    expect(() => initProject(root, { name: "demo", clients: { web: "web" } }, toolkit)).toThrow(/already exists/);

    const { files } = initProject(root, { name: "renamed", clients: { web: "web" }, force: true }, toolkit);
    expect(readJson(join(root, ".agentic/config.json")).name).toBe("renamed");
    expect(readFileSync(join(root, ".agentic/overview.md"), "utf8")).toBe("my notes");
    expect(files.find((f) => f.path.endsWith("overview.md"))?.action).toBe("kept");
  });

  it("rejects a client the toolkit has no plugin for", () => {
    expect(() => initProject(root, { name: "demo", clients: { tv: "tv" } }, toolkit)).toThrow(/Unknown client.*tv/);
    expect(existsSync(join(root, ".agentic"))).toBe(false);
  });
});

describe("parseClientFlags", () => {
  it("defaults the folder to the client id", () => {
    expect(parseClientFlags(["web", "android=apps/android"])).toEqual({ web: "web", android: "apps/android" });
  });
});
