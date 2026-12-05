/**
 * Writes the code templates of a Reflex skill's reference file into a folder: every block
 * whose section heading (or, under "Services", first comment line) names a file under `prefix`.
 * Used by check-reflex-templates.ts and by the role evals, which build the Counter from them.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const TOOLKIT = join(import.meta.dir, "..");

export function extractTemplates(skillCode: string, prefix: string, skip: RegExp, servicesDir: string, dest: string) {
  const md = readFileSync(join(TOOLKIT, skillCode), "utf8");
  for (const section of md.split(/^## /m).slice(1)) {
    const [head = "", ...rest] = section.split("\n");
    if (skip.test(head)) continue;
    const body = rest.join("\n");
    const paths = [...head.matchAll(new RegExp("`(" + prefix + "[^`]+)`", "g"))].map((m) => m[1]!);
    const blocks = [...body.matchAll(/```(?:ts|tsx|swift|kotlin|toml|json)\n([\s\S]*?)```/g)].map((m) => m[1]!);
    const files: [string, string][] = head.startsWith("Services")
      ? blocks.map((b) => [join(servicesDir, /\/\/ (\S+?)[:\s]/.exec(b)![1]!), b])
      : paths.map((p, i) => [p, blocks[i]!]);
    if (!head.startsWith("Services") && paths.length !== blocks.length) throw new Error(`${skillCode}: "${head}" names ${paths.length} files but has ${blocks.length} blocks`);
    for (const [p, b] of files) {
      mkdirSync(dirname(join(dest, p)), { recursive: true });
      writeFileSync(join(dest, p), b);
    }
  }
}

/** The web Counter app (Core + CLI, no React) as the web skill's templates write it. */
export function webCounter(dest: string) {
  extractTemplates("plugins/web/skills/reflex-web/references/code.md", "web/", /^React/, "web/core/src/services", dest);
}

/** The journey SDK and its example Counter journeys and fixtures, from the core skill. */
export function journeySdk(dest: string) {
  extractTemplates("plugins/core/skills/reflex/references/sdk.md", "journeys/", /^$/, "journeys", dest);
}
