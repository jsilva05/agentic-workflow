import { spawnSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { loadToolkit } from "../toolkit.js";
import { initProject, type InitOptions } from "./init.js";

export interface InitFlags {
  name?: string;
  /** Repeated `--client web` or `--client web=apps/web` */
  client: string[];
  force?: boolean;
  /** commander sets this to false with --no-companions */
  companions: boolean;
  /** commander sets this to false with --no-install */
  install: boolean;
}

/** Turn `["web", "android=apps/android"]` into `{ web: "web", android: "apps/android" }`. */
export function parseClientFlags(values: string[]): Record<string, string> {
  return Object.fromEntries(
    values.map((v) => {
      const [id = "", path] = v.split("=", 2);
      return [id.trim(), (path ?? id).trim()];
    }),
  );
}

export async function runInit(dir: string, flags: InitFlags) {
  const root = resolve(dir);
  const toolkit = loadToolkit();
  let opts: InitOptions = {
    name: flags.name ?? basename(root),
    clients: parseClientFlags(flags.client),
    force: flags.force,
    companions: flags.companions,
  };

  if (flags.client.length === 0) {
    if (!stdin.isTTY) throw new Error("No clients given. Pass --client <id>[=<path>] (repeatable).");
    opts = await ask(opts, toolkit.clients);
  }

  const { files, plugins } = initProject(root, opts, toolkit);
  for (const f of files) console.log(`${f.action.padEnd(7)} ${f.path}`);

  if (flags.install) {
    const failed = installPlugins(root, plugins);
    if (failed.length) {
      process.exitCode = 1;
      console.error(`\nCould not install: ${failed.join(", ")}. Retry with: claude plugin install <plugin> --scope project`);
      return;
    }
  }
  console.log(`\nNext: describe the app in .agentic/overview.md (or let the Architect fill it on the first ask).`);
  // Headless roles (`claude -p`) never ask; only the first interactive session does.
  console.log(`The first Architect session asks you to trust this folder; answering no ends the session.`);
}

/**
 * Enabling a plugin in .claude/settings.json does not install it; Claude Code only
 * offers to do that in an interactive session, and headless roles never get the offer.
 * Returns the plugins that failed to install.
 */
function installPlugins(root: string, plugins: string[]): string[] {
  const bin = process.env.AGENTIC_CLAUDE_BIN ?? "claude";
  const failed: string[] = [];
  for (const plugin of plugins) {
    console.log(`install ${plugin}`);
    const r = spawnSync(bin, ["plugin", "install", plugin, "--scope", "project"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    if (r.error && (r.error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`"${bin}" not found. Install Claude Code, or pass --no-install and install the plugins later.`);
    }
    if (r.status !== 0) failed.push(plugin);
  }
  return failed;
}

async function ask(opts: InitOptions, available: string[]): Promise<InitOptions> {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const name = (await rl.question(`Project name (${opts.name}): `)).trim() || opts.name;
    const picked = (await rl.question(`Clients, comma-separated [${available.join(", ")}]: `))
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const clients: Record<string, string> = {};
    for (const id of picked) {
      clients[id] = (await rl.question(`Folder for ${id} (${id}): `)).trim() || id;
    }
    return { ...opts, name, clients };
  } finally {
    rl.close();
  }
}
