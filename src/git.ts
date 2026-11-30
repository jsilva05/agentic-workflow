import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Commit the given paths if the project is a git repo. Returns the short sha,
 * or undefined when there is no repo or nothing changed.
 */
export function commitPaths(cwd: string, paths: string[], message: string): string | undefined {
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    git("rev-parse", "--is-inside-work-tree");
  } catch {
    return undefined;
  }
  paths = paths.filter((p) => existsSync(join(cwd, p)));
  if (paths.length === 0) return undefined;
  git("add", "--", ...paths);
  if (git("diff", "--cached", "--name-only", "--", ...paths) === "") return undefined;
  git("commit", "-m", message, "--", ...paths);
  return git("rev-parse", "--short", "HEAD");
}
