import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

export function modelFor(config: ProjectConfig, role: RoleId): Model {
  return config.models[role] ?? DEFAULT_MODELS[role];
}

export function loadTemplate(name: string, toolkitRoot = TOOLKIT_ROOT): string {
  return readFileSync(join(toolkitRoot, "plugins", CORE_PLUGIN, "templates", name), "utf8");
}
