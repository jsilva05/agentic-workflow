/**
 * Fails when a plugin changed without a version bump. Claude Code caches plugins by
 * version, so projects never see a change that keeps the old number.
 *
 *   bun scripts/check-plugin-versions.ts [base]   (default base: origin/main)
 *
 * Compares the working tree with where it branched from `base`. CI runs it on pull requests.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const Manifest = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/, "must be MAJOR.MINOR.PATCH") });

/** -1, 0 or 1, comparing two MAJOR.MINOR.PATCH versions. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! < pb[i]! ? -1 : 1;
  }
  return 0;
}

export interface PluginVersions {
  /** Version on the base branch; undefined for a new plugin. */
  before?: string;
  after: string;
}

/**
 * One problem per plugin that has changed files but no higher version.
 * `changed` holds repo-relative paths; `versions` is keyed by plugin name.
 */
export function versionProblems(changed: string[], versions: Record<string, PluginVersions>): string[] {
  const touched = new Set(changed.map((p) => /^plugins\/([^/]+)\//.exec(p)?.[1]).filter((n): n is string => n !== undefined));
  const problems: string[] = [];
  for (const name of [...touched].sort()) {
    const v = versions[name];
    if (!v) continue; // the plugin was removed
    if (v.before !== undefined && compareVersions(v.after, v.before) <= 0) {
      problems.push(`plugins/${name} changed but its version is still ${v.after} (was ${v.before}): bump it in plugins/${name}/.claude-plugin/plugin.json`);
    }
  }
  return problems;
}

function main() {
  const base = process.argv[2] ?? "origin/main";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
  const mergeBase = git("merge-base", base, "HEAD").trim();
  // Committed and uncommitted changes since the branch point, new files included.
  const changed = [
    ...git("diff", "--name-only", mergeBase).split("\n"),
    ...git("ls-files", "--others", "--exclude-standard", "plugins").split("\n"),
  ].filter(Boolean);

  const versions: Record<string, PluginVersions> = {};
  for (const name of readdirSync("plugins")) {
    const path = join("plugins", name, ".claude-plugin", "plugin.json");
    if (!existsSync(path)) continue;
    const after = Manifest.parse(JSON.parse(readFileSync(path, "utf8"))).version;
    let before: string | undefined;
    try {
      before = Manifest.parse(JSON.parse(git("show", `${mergeBase}:${path}`))).version;
    } catch {
      before = undefined; // new plugin
    }
    versions[name] = { after, ...(before !== undefined && { before }) };
  }

  const problems = versionProblems(changed, versions);
  for (const p of problems) console.error(p);
  if (problems.length > 0) process.exit(1);
  console.log("Plugin versions OK");
}

if (import.meta.main) main();
