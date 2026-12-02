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

function tryGit(cwd: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

export interface Commit {
  sha: string;
  /** ISO date of the commit. */
  date: string;
  message: string;
}

/**
 * The orchestrator's commits for one ask, newest first: their messages start with
 * "<id>: " and they touch the ask's folder. Empty outside a repo.
 */
export function askCommits(cwd: string, id: string, askDir: string): Commit[] {
  const out = tryGit(cwd, ["log", "--format=%h%x09%cI%x09%s", `--grep=^${id}: `, "--", askDir]) ?? "";
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", date = "", ...rest] = line.split("\t");
      return { sha, date, message: rest.join("\t") };
    });
}

/** Short sha of HEAD, or undefined outside a repo or before the first commit. */
export function headSha(cwd: string): string | undefined {
  return tryGit(cwd, ["rev-parse", "--short", "HEAD"])?.trim() || undefined;
}

/**
 * Everything that changed under `path` since `sha`: committed, staged, unstaged
 * and new files. Undefined outside a repo.
 */
export function diffSince(cwd: string, sha: string, path: string): string | undefined {
  // Mark untracked files as "intent to add" so the diff shows them, then undo that.
  const untracked = (tryGit(cwd, ["ls-files", "--others", "--exclude-standard", "--", path]) ?? "").split("\n").filter(Boolean);
  if (untracked.length) tryGit(cwd, ["add", "--intent-to-add", "--", ...untracked]);
  const diff = tryGit(cwd, ["diff", sha, "--", path]);
  if (untracked.length) tryGit(cwd, ["reset", "-q", "--", ...untracked]);
  return diff;
}
