import { describe, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeRunner } from "../src/runner/claude.js";
import type { RoleRun } from "../src/runner/types.js";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A stand-in for `claude -p`: runs the given shell body in the run's folder. */
function fakeClaude(dir: string, body: string): string {
  const bin = join(dir, "fake-claude");
  writeFileSync(bin, `#!/bin/sh\n${body}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const role = (cwd: string): RoleRun => ({
  role: "qa-exploratory",
  model: "sonnet",
  cwd,
  interactive: false,
  instructions: "",
  allowedTools: [],
  inputs: [],
  outputs: ["report.md"],
  client: "web",
  task: "test",
});

describe("ClaudeRunner, headless", () => {
  it("ends a role that wrote its report but waits on a server it left running, and the server with it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-"));
    // Like Claude Code waiting for a background dev server: report written, then a wait that never ends.
    const bin = fakeClaude(dir, `echo "---" > report.md\nsleep 300 &\necho $! > server.pid\nwait`);
    const result = await new ClaudeRunner(bin, 600).run(role(dir));

    expect(result).toMatchObject({ exitCode: 0, endedIdle: true });
    const server = Number(readFileSync(join(dir, "server.pid"), "utf8"));
    await Bun.sleep(300);
    expect(alive(server)).toBe(false);
  });

  it("leaves a role alone while its report isn't written yet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-"));
    // Busy for longer than the idle limit, then writes its report and exits on its own.
    const bin = fakeClaude(dir, `sleep 1.5\necho "---" > report.md`);
    const result = await new ClaudeRunner(bin, 400).run(role(dir));

    expect(result.exitCode).toBe(0);
    expect(result.endedIdle).toBeUndefined();
    expect(existsSync(join(dir, "report.md"))).toBe(true);
  });

  it("passes the role's effort level to Claude Code", async () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-"));
    const bin = fakeClaude(dir, `echo "$@" > args.txt\necho "---" > report.md`);
    await new ClaudeRunner(bin, 60_000).run({ ...role(dir), effort: "medium" });
    expect(readFileSync(join(dir, "args.txt"), "utf8")).toContain("--effort medium");
    await new ClaudeRunner(bin, 60_000).run(role(dir));
    expect(readFileSync(join(dir, "args.txt"), "utf8")).not.toContain("--effort");
  });

});

describe("ClaudeRunner, interactive", () => {
  const interactive = (dir: string, finished: () => boolean): RoleRun => ({ ...role(dir), interactive: true, finished });
  const approved = (dir: string) => () => existsSync(join(dir, "report.md")) && readFileSync(join(dir, "report.md"), "utf8").includes("approved: true");

  it("ends the session once the work is approved and the session is quiet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-"));
    // A session waiting for the user to type /exit: Ctrl+C ends it.
    const bin = fakeClaude(dir, `trap 'exit 130' INT\necho "approved: true" > report.md\nwhile true; do sleep 0.1; done`);
    const result = await new ClaudeRunner(bin, 60_000, 300).run(interactive(dir, approved(dir)));
    expect(result).toMatchObject({ exitCode: 0, endedIdle: true });
  });

  it("leaves the session to the user while the work isn't approved", async () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-"));
    // A draft, then the user ends the session themselves a while later.
    const bin = fakeClaude(dir, `echo "approved: false" > report.md\nsleep 1.5`);
    const result = await new ClaudeRunner(bin, 60_000, 300).run(interactive(dir, approved(dir)));
    expect(result.exitCode).toBe(0);
    expect(result.endedIdle).toBeUndefined();
  });
});

