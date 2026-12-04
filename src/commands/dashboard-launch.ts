import { spawn } from "node:child_process";
import { join } from "node:path";
import { TOOLKIT_ROOT } from "../toolkit.js";

/** Ports tried in order; another project's dashboard can hold one, so the next is used. */
const FIRST_PORT = 4317;
const PORTS = 10;
/** A background dashboard stops itself after this long with no page open (the page polls every 2 s). */
const IDLE_EXIT_MINUTES = 60;

/** What's on a port: this project's dashboard (its root), something else, or nothing. */
async function probe(port: number): Promise<string | "other" | undefined> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/project`, { signal: AbortSignal.timeout(800) });
    const body = (await res.json().catch(() => ({}))) as { root?: unknown };
    return typeof body.root === "string" ? body.root : "other";
  } catch (e) {
    // Nothing listening: the port is free. Anything else (a timeout) means it's taken.
    return (e as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED" || String(e).includes("ECONNREFUSED") || String(e).includes("Unable to connect") ? undefined : "other";
  }
}

/** Opens a URL in the user's default browser. */
export function openInBrowser(url: string) {
  const [cmd, args] =
    process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : ["xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

/**
 * Makes sure this project's dashboard is running, so a run's designs, reports and rounds are one
 * click away. Reuses one that's already up; otherwise starts it in the background (it outlives this
 * command, and stops itself an hour after the last page closes) and opens it in the default browser.
 * Returns its URL, or undefined when it couldn't start (the run goes on without it).
 */
export async function ensureDashboard(
  root: string,
  hash = "",
  { open = openInBrowser, onStart = (_pid: number) => {} }: { open?: (url: string) => void; onStart?: (pid: number) => void } = {},
): Promise<string | undefined> {
  for (let port = FIRST_PORT; port < FIRST_PORT + PORTS; port++) {
    const who = await probe(port);
    if (who === root) return `http://localhost:${port}/${hash}`;
    if (who !== undefined) continue;

    const child = spawn(process.execPath, [join(TOOLKIT_ROOT, "src", "cli.ts"), "dashboard", "-C", root, "--port", String(port), "--idle-exit", String(IDLE_EXIT_MINUTES)], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    if (child.pid) onStart(child.pid);
    for (let i = 0; i < 40; i++) {
      await Bun.sleep(125);
      if ((await probe(port)) === root) {
        const url = `http://localhost:${port}/${hash}`;
        open(url);
        return url;
      }
    }
    return undefined;
  }
  return undefined;
}
