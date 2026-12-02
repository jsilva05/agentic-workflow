import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  AGENTIC_DIR,
  DEFAULT_MODELS,
  ROLE_OVERRIDES_DIR,
  type ClientId,
  type Model,
  type ProjectConfig,
  type RoleId,
} from "./formats/index.js";
import { CORE_PLUGIN, TOOLKIT_ROOT } from "./toolkit.js";

/**
 * A role's instructions are built from up to four layers, most generic first:
 *   1. toolkit: plugins/core/roles/<role>.md
 *   2. toolkit: plugins/<client>/roles/<role>.md
 *   3. project: .agentic/roles/<role>.md
 *   4. project: .agentic/roles/<client>/<role>.md
 * Missing layers are skipped; at least one toolkit layer must exist.
 */
export function loadInstructions(projectRoot: string, role: RoleId, client?: ClientId, toolkitRoot = TOOLKIT_ROOT): string {
  const overrides = join(projectRoot, AGENTIC_DIR, ROLE_OVERRIDES_DIR);
  const toolkitLayers = [
    join(toolkitRoot, "plugins", CORE_PLUGIN, "roles", `${role}.md`),
    client && join(toolkitRoot, "plugins", client, "roles", `${role}.md`),
  ];
  const projectLayers = [join(overrides, `${role}.md`), client && join(overrides, client, `${role}.md`)];

  const read = (paths: (string | undefined)[]) =>
    paths.filter((p): p is string => !!p && existsSync(p)).map((p) => readFileSync(p, "utf8").trim());

  const base = read(toolkitLayers);
  if (base.length === 0) throw new Error(`The toolkit has no instructions for role "${role}"${client ? ` (${client})` : ""}.`);
  const project = read(projectLayers);

  return [...base, ...(project.length ? ["# Project-specific rules (these win over the above)", ...project] : [])].join("\n\n");
}

/** `plugins/<client>/permissions.json`: commands a client's roles need, e.g. its build and test tools. */
const ClientPermissions = z.object({ allowedTools: z.array(z.string().min(1)) });

/**
 * Tools a role may use without approval: the client plugin's list plus the project's.
 * Headless roles have no one to approve a command, so anything not listed (and not
 * read-only) is refused. Roles without a client (the Architect) get none.
 */
export function allowedToolsFor(config: ProjectConfig, client?: ClientId, toolkitRoot = TOOLKIT_ROOT): string[] {
  if (!client) return [];
  const file = join(toolkitRoot, "plugins", client, "permissions.json");
  const fromPlugin = existsSync(file) ? ClientPermissions.parse(JSON.parse(readFileSync(file, "utf8"))).allowedTools : [];
  return [...new Set([...fromPlugin, ...(config.clients[client]?.allowedTools ?? [])])];
}

export function modelFor(config: ProjectConfig, role: RoleId): Model {
  return config.models[role] ?? DEFAULT_MODELS[role];
}

export function loadTemplate(name: string, toolkitRoot = TOOLKIT_ROOT): string {
  return readFileSync(join(toolkitRoot, "plugins", CORE_PLUGIN, "templates", name), "utf8");
}
