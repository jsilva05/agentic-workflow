#!/usr/bin/env node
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
import { runInit, type InitFlags } from "./commands/init-cli.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

const program = new Command()
  .name("orchestrator")
  .description("Runs a clean-slate team of Claude Code roles on a project")
  .version(pkg.version);

const notYet = (step: string) => () => {
  console.error(`Not implemented yet (${step}).`);
  process.exitCode = 1;
};

program
  .command("init")
  .description("Set up .agentic/ and the role plugins in a project")
  .argument("[projectRoot]", "project folder", ".")
  .option("--name <name>", "project name (default: folder name)")
  .option("--client <id[=path]>", "enable a client, optionally with its code folder (repeatable)", (v: string, acc: string[]) => [...acc, v], [] as string[])
  .option("--force", "overwrite an existing .agentic/config.json")
  .action(async (root: string, flags: InitFlags) => {
    try {
      await runInit(root, flags);
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 1;
    }
  });
program.command("new").argument("<request>").description("Start a new ask").action(notYet("step 3"));
program.command("iterate").argument("<askId>").argument("<change>").description("Reopen an ask with a change").action(notYet("step 5"));
program.command("status").argument("[askId]").description("Show where asks stand").action(notYet("step 3"));
program.command("dashboard").description("Open the history dashboard").action(notYet("step 7"));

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
