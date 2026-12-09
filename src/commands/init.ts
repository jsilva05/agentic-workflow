import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { z } from "zod";
import {
  AGENTIC_DIR,
  ASKS_DIR,
  CONFIG_FILE,
  OVERVIEW_FILE,
  ProjectConfig,
  ROLE_OVERRIDES_DIR,
} from "../formats/index.js";
import { COMPANION_PLUGINS, CORE_PLUGIN, type Toolkit } from "../toolkit.js";

export interface InitOptions {
  name: string;
  /** client id → folder of its code, relative to the project root */
  clients: Record<string, string>;
  /** Overwrite an existing .agentic/config.json. Other existing files are never overwritten. */
  force?: boolean;
  /** Also enable Anthropic's companion plugins (default true). */
  companions?: boolean;
}

export interface InitResult {
  /** Paths relative to the project root, with what happened to each. */
  files: { path: string; action: "created" | "updated" | "kept" }[];
  /**
   * Plugins init enabled, as `plugin@marketplace`. Declaring them in settings.json
   * does not install them; `claude plugin install` must still run for each.
   */
  plugins: string[];
}

/** Only the keys init touches; everything else in settings.json is preserved as-is. */
const ClaudeSettings = z
  .object({
    enabledPlugins: z.record(z.string(), z.boolean()).optional(),
    extraKnownMarketplaces: z.record(z.string(), z.unknown()).optional(),
  })
  .loose();

/**
 * Set up a project to be driven by the orchestrator:
 * `.agentic/` (config, overview, role overrides), `asks/`, and the role plugins
 * enabled in `.claude/settings.json`.
 */
export function initProject(root: string, opts: InitOptions, toolkit: Toolkit): InitResult {
  const unknown = Object.keys(opts.clients).filter((c) => !toolkit.clients.includes(c));
  if (unknown.length) {
    throw new Error(`Unknown client(s): ${unknown.join(", ")}. Available: ${toolkit.clients.join(", ")}`);
  }

  const configPath = join(root, AGENTIC_DIR, CONFIG_FILE);
  if (existsSync(configPath) && !opts.force) {
    throw new Error(`${relative(root, configPath)} already exists. Use --force to overwrite it.`);
  }

  // Build the config through the schema, so init can never write an invalid one.
  const config = ProjectConfig.parse({
    toolkitVersion: toolkit.version,
    name: opts.name,
    clients: Object.fromEntries(Object.entries(opts.clients).map(([id, path]) => [id, { path }])),
  });

  const files: InitResult["files"] = [];
  const write = (path: string, content: string, overwrite: boolean) => {
    const abs = join(root, path);
    const existed = existsSync(abs);
    if (existed && !overwrite) {
      files.push({ path, action: "kept" });
      return;
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    files.push({ path, action: existed ? "updated" : "created" });
  };

  write(join(AGENTIC_DIR, CONFIG_FILE), JSON.stringify(config, null, 2) + "\n", true);
  write(join(AGENTIC_DIR, OVERVIEW_FILE), overviewTemplate(config.name), false);
  write(join(AGENTIC_DIR, ROLE_OVERRIDES_DIR, "README.md"), ROLES_README, false);
  write(join(ASKS_DIR, ".gitkeep"), "", false);
  // `orchestrator render` writes screenshots here for roles to look at; they're not history.
  write(join(AGENTIC_DIR, ".gitignore"), "renders/\n", false);

  const settingsPath = join(".claude", "settings.json");
  const { content, plugins } = mergeSettings(join(root, settingsPath), Object.keys(config.clients), toolkit, opts.companions ?? true);
  write(settingsPath, content, true);

  return { files, plugins };
}

function mergeSettings(path: string, clients: string[], toolkit: Toolkit, companions: boolean): { content: string; plugins: string[] } {
  let settings: z.infer<typeof ClaudeSettings> = {};
  if (existsSync(path)) {
    const parsed = ClaudeSettings.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) throw new Error(`.claude/settings.json is not in the expected shape: ${z.prettifyError(parsed.error)}`);
    settings = parsed.data;
  }

  const sources = [
    { marketplace: toolkit.marketplaceName, repo: toolkit.marketplaceRepo, plugins: [CORE_PLUGIN, ...clients] },
    ...(companions ? COMPANION_PLUGINS : []),
  ];
  const enabled: string[] = [];
  for (const { marketplace, repo, plugins } of sources) {
    const ids = plugins.map((p) => `${p}@${marketplace}`);
    settings.extraKnownMarketplaces = { ...settings.extraKnownMarketplaces, [marketplace]: { source: { source: "github", repo } } };
    settings.enabledPlugins = { ...settings.enabledPlugins, ...Object.fromEntries(ids.map((id) => [id, true])) };
    enabled.push(...ids);
  }
  return { content: JSON.stringify(settings, null, 2) + "\n", plugins: enabled };
}

const overviewTemplate = (name: string) => `# ${name}

The Architect reads this before every ask and keeps it up to date. Facts only: no history, no reasoning.

## What the app does

## Main flows

## Dependencies
<!-- Backend APIs, SDKs, third-party services -->

## External needs
<!-- Push notifications, payments, analytics, store accounts... -->

## Constraints
<!-- Platforms and minimum versions, accessibility, performance, legal -->
`;

const ROLES_README = `# Role overrides

Optional. Add \`<role>.md\` here to give one role extra rules for this project only,
for example \`developer.md\` or \`reviewer-a.md\`. Use \`<client>/<role>.md\` (e.g. \`web/developer.md\`)
for rules that apply to one client only. They are layered on top of the toolkit's role.

Roles: architect, designer, analyst, developer, reviewer (or reviewer-a and reviewer-b in pair mode), qa-automation, qa-exploratory, utility.
`;
