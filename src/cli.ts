#!/usr/bin/env bun
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Command } from "commander";
import { z } from "zod";
import {
  AGENTIC_DIR,
  ASKS_DIR,
  AskMeta,
  CONFIG_FILE,
  ProjectConfig,
  askPaths,
  parseEventsJsonl,
} from "./formats/index.js";
import { runDashboard, type DashboardFlags } from "./commands/dashboard-cli.js";
import { runInit, type InitFlags } from "./commands/init-cli.js";
import { runRender, type RenderFlags } from "./commands/render-cli.js";
import { runApprove, runIterate, runNew, runRun, runStatus, type ProjectFlags, type RunFlags } from "./commands/new-cli.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

const program = new Command()
  .name("orchestrator")
  .description("Runs a clean-slate team of Claude Code roles on a project")
  .version(pkg.version);

program
  .command("init")
  .description("Set up .agentic/ and the role plugins in a project")
  .argument("[projectRoot]", "project folder", ".")
  .option("--name <name>", "project name (default: folder name)")
  .option("--client <id[=path]>", "enable a client, optionally with its code folder (repeatable)", (v: string, acc: string[]) => [...acc, v], [] as string[])
  .option("--force", "overwrite an existing .agentic/config.json")
  .option("--no-companions", "don't enable Anthropic's design, engineering and example-skills plugins")
  .option("--no-install", "only write .claude/settings.json; don't run `claude plugin install`")
  .action(async (root: string, flags: InitFlags) => {
    try {
      await runInit(root, flags);
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 1;
    }
  });
const withErrors =
  <A extends unknown[]>(fn: (...args: A) => unknown) =>
  async (...args: A) => {
    try {
      await fn(...args);
    } catch (e) {
      console.error(e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message);
      process.exitCode = 1;
    }
  };

program
  .command("new")
  .description("Start a new ask and take it as far as it can go, starting with the Architect")
  .argument("<request>", "what you want built, in your own words")
  .option("-C, --project <dir>", "project folder", ".")
  .option("--runner <kind>", "claude, or stub to try the flow without Claude", "claude")
  .option("--no-commit", "don't commit after each stage")
  .option("--no-dashboard", "don't start the dashboard or open it in the browser")
  .option("--stop-after <stage>", "stop once this stage is done (intake, design, analysis, implementation)")
  .action(withErrors((request: string, flags: RunFlags) => runNew(request, flags)));

program
  .command("run")
  .description("Resume an ask from where each client stopped (also retries blocked stages)")
  .argument("<askId>", "e.g. ASK-3")
  .option("-C, --project <dir>", "project folder", ".")
  .option("--runner <kind>", "claude, or stub to try the flow without Claude", "claude")
  .option("--no-commit", "don't commit after each stage")
  .option("--no-dashboard", "don't start the dashboard or open it in the browser")
  .option("--stop-after <stage>", "stop once this stage is done")
  .action(withErrors((askId: string, flags: RunFlags) => runRun(askId, flags)));
program
  .command("iterate")
  .description("Reopen an ask with a change: the Architect updates the tech note, then each client redoes what the change affects")
  .argument("<askId>", "e.g. ASK-3")
  .argument("<change>", "what should change, in your own words")
  .option("-C, --project <dir>", "project folder", ".")
  .option("--runner <kind>", "claude, or stub to try the flow without Claude", "claude")
  .option("--no-commit", "don't commit after each stage")
  .option("--no-dashboard", "don't start the dashboard or open it in the browser")
  .option("--stop-after <stage>", "stop once this stage is done")
  .action(withErrors((askId: string, change: string, flags: RunFlags) => runIterate(askId, change, flags)));
program
  .command("approve")
  .description("Approve a client's design after its Designer's session ended without it (look at it on the dashboard first)")
  .argument("<askId>", "e.g. ASK-3")
  .argument("<client>", "e.g. android")
  .option("-C, --project <dir>", "project folder", ".")
  .option("--no-commit", "don't commit the approval")
  .action(withErrors((askId: string, client: string, flags: ProjectFlags & { commit: boolean }) => runApprove(askId, client, flags)));
program
  .command("status")
  .description("Show where asks stand, or one ask's full history")
  .argument("[askId]", "e.g. ASK-3")
  .option("-C, --project <dir>", "project folder", ".")
  .action(withErrors((askId: string | undefined, flags: ProjectFlags) => runStatus(askId, flags)));
program
  .command("dashboard")
  .description("Serve the history dashboard on localhost: asks, timelines, rounds, usage and deliverables")
  .option("-C, --project <dir>", "project folder", ".")
  .option("--port <port>", "port to listen on", "4317")
  .option("--idle-exit <minutes>", "stop after this many minutes with no page open")
  .action(withErrors((flags: DashboardFlags) => runDashboard(flags)));

program
  .command("render")
  .description("Screenshot HTML files or URLs in headless Chromium, so a role can see what it built")
  .argument("<targets...>", "HTML files or http(s) URLs")
  .option("-C, --project <dir>", "project folder (renders go to its .agentic/renders/)", ".")
  .option("--widths <px>", "viewport widths, comma-separated", "375,1280")
  .option("--dark", "also render with prefers-color-scheme: dark")
  .option("--out <dir>", "folder for the PNGs")
  .action(withErrors((targets: string[], flags: RenderFlags) => runRender(targets, flags)));

program
  .command("validate")
  .description("Check .agentic/config.json and every ask in a project against the toolkit formats")
  .argument("[projectRoot]", "project folder", ".")
  .action((root: string) => {
    const problems: string[] = [];
    const check = (label: string, fn: () => void) => {
      try {
        fn();
      } catch (e) {
        problems.push(`${label}: ${e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message}`);
      }
    };

    check(CONFIG_FILE, () => ProjectConfig.parse(JSON.parse(readFileSync(join(root, AGENTIC_DIR, CONFIG_FILE), "utf8"))));

    const asksDir = join(root, ASKS_DIR);
    const ids = existsSync(asksDir) ? readdirSync(asksDir).filter((d) => /^ASK-\d+$/.test(d)) : [];
    for (const id of ids) {
      const p = askPaths(root, id);
      check(`${id}/ask.json`, () => AskMeta.parse(JSON.parse(readFileSync(p.meta, "utf8"))));
      check(`${id}/events.jsonl`, () => parseEventsJsonl(readFileSync(p.events, "utf8")));
    }

    if (problems.length) {
      console.error(problems.join("\n\n"));
      process.exitCode = 1;
    } else {
      console.log(`OK: config and ${ids.length} ask(s) valid.`);
    }
  });

await program.parseAsync();
