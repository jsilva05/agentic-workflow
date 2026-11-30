import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * Facts about the installed toolkit itself (version, where its plugins come from).
 * Read from the package's own files so nothing is hard-coded twice.
 */

/** Package root: one level above src/ (dev) or dist/ (installed). */
export const TOOLKIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const PackageJson = z.object({
  version: z.string(),
  repository: z.object({ url: z.string() }),
});

const Marketplace = z.object({
  name: z.string(),
  plugins: z.array(z.object({ name: z.string(), description: z.string().optional() })),
});

/** The plugin that holds the client-agnostic roles; every other plugin is a client. */
export const CORE_PLUGIN = "core";

export function loadToolkit(root = TOOLKIT_ROOT) {
  const pkg = PackageJson.parse(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));
  const marketplace = Marketplace.parse(JSON.parse(readFileSync(join(root, ".claude-plugin", "marketplace.json"), "utf8")));

  const repo = /github\.com[/:]([^/]+\/[^/.]+)/.exec(pkg.repository.url)?.[1];
  if (!repo) throw new Error(`package.json repository is not a GitHub URL: ${pkg.repository.url}`);

  return {
    version: pkg.version,
    marketplaceName: marketplace.name,
    /** GitHub "owner/repo" Claude Code installs the plugins from. */
    marketplaceRepo: repo,
    clients: marketplace.plugins.filter((p) => p.name !== CORE_PLUGIN).map((p) => p.name),
  };
}
export type Toolkit = ReturnType<typeof loadToolkit>;
