# The journey SDK

Copy these files into a new app's `journeys/` folder. The SDK has no dependencies: it starts the platform's CLI, speaks the line protocol (`protocol.md`), and adds two waiting helpers on top of `bun:test`.

## `journeys/package.json`

```json
{
  "name": "journeys",
  "private": true,
  "type": "module",
  "scripts": {
    "test:web": "REFLEX_PLATFORM=web bun test",
    "test:ios": "swift build -c release --package-path ../ios && REFLEX_PLATFORM=ios bun test",
    "test:android": "../android/gradlew -p ../android -q :cli:installDist && REFLEX_PLATFORM=android bun test",
    "parity": "bun run test:web && bun run test:ios && bun run test:android"
  },
  "devDependencies": { "@types/bun": "^1.4.5" }
}
```

## `journeys/sdk.ts`

```ts
import { test } from "bun:test";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** How to start each platform's CLI, from journeys/. Build iOS and Android first (the test:* scripts do). */
const CLI: Record<string, string[]> = {
  web: ["bun", join(import.meta.dir, "../web/cli/main.ts")],
  ios: [join(import.meta.dir, "../ios/.build/release/reflex")],
  android: [join(import.meta.dir, "../android/cli/build/install/cli/bin/cli")],
};

const WAIT_MS = 2000;
const POLL_MS = 25;

export type State = Record<string, any>;
export interface Node {
  name: string;
  state: State;
  actions: { name: string; input?: object }[];
}
interface Response {
  ok: boolean;
  path?: string[];
  node?: Node;
  lent?: { name: string; from: string }[];
  error?: { code: string; message: string; available?: string[] };
}

/** One CLI process for one journey. Commands are answered in order, one line each. */
class Session {
  private pending: ((r: Response) => void)[] = [];
  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on("line", (line) => this.pending.shift()?.(JSON.parse(line)));
    // A CLI that exits (quit, crash) closes its stdin; don't let a late write turn into an unhandled EPIPE.
    child.stdin.on("error", () => {});
    child.on("exit", (code) => this.pending.splice(0).forEach((resolve) => resolve({ ok: false, error: { code: "cli_exited", message: `the CLI exited (${code})` } })));
  }

  static start(platform: string, fixture: string): Session {
    const cmd = CLI[platform];
    if (!cmd) throw new Error(`REFLEX_PLATFORM must be one of ${Object.keys(CLI).join(", ")}; got "${platform}"`);
    return new Session(spawn(cmd[0]!, [...cmd.slice(1), "--fixtures", join(import.meta.dir, "fixtures", `${fixture}.json`)]));
  }

  async send(command: string): Promise<Response> {
    const answer = new Promise<Response>((resolve) => this.pending.push(resolve));
    this.child.stdin.write(command + "\n");
    const r = await answer;
    if (!r.ok && r.error?.code === "network_blocked") throw new Error(`The app tried the network with no fixture for it: ${r.error.message}`);
    return r;
  }

  close() {
    if (this.child.exitCode === null) this.child.kill();
  }
}

/** What a journey can do: exactly what a user can, plus reading what they'd see. */
export class App {
  constructor(private readonly session: Session) {}

  /** The focused screen, raw. */
  async ls(): Promise<Node> {
    const r = await this.session.send("ls");
    if (!r.ok) throw new Error(`ls failed: ${r.error?.code} ${r.error?.message}`);
    return r.node!;
  }

  /** Quits and relaunches the app with the same fixture services: what it stored survives, like a real relaunch. */
  async restart(): Promise<Node> {
    const r = await this.session.send("restart");
    if (!r.ok) throw new Error(`restart failed: ${r.error?.code} ${r.error?.message}`);
    return r.node!;
  }

  /** Waits until the focused screen is `screen` (and `expect` holds on its state). Returns the state. */
  async precondition(screen: string, expect?: (s: State) => boolean): Promise<State> {
    return this.waitFor(`precondition ${screen}`, (n) => n.name === screen && (!expect || expect(n.state)), expect);
  }

  /** Does what a user would: sends `action` (with `input`), then waits until `expect` holds. Returns the state. */
  async act(action: string, input?: object, expect?: (s: State) => boolean): Promise<State> {
    const r = await this.session.send(`do ${action}${input === undefined ? "" : " " + JSON.stringify(input)}`);
    if (!r.ok) {
      const available = r.error?.available ? ` Available: ${r.error.available.join(", ")}.` : "";
      throw new Error(`act ${action}: ${r.error?.code}: ${r.error?.message}.${available}`);
    }
    if (!expect) return r.node!.state;
    return this.waitFor(`act ${action}`, (n) => expect(n.state), expect);
  }

  /** Polls ls; on timeout, fails with the step, the expectation and the last state seen. */
  private async waitFor(step: string, ok: (n: Node) => boolean, expect?: (s: State) => boolean): Promise<State> {
    const until = Date.now() + WAIT_MS;
    let last: Node | undefined;
    while (Date.now() < until) {
      last = await this.ls();
      if (ok(last)) return last.state;
      await Bun.sleep(POLL_MS);
    }
    throw new Error(
      `${step} didn't happen within ${WAIT_MS} ms.\n` +
        (expect ? `  expected: ${expect.toString()}\n` : "") +
        `  last screen: ${last?.name}\n  last state: ${JSON.stringify(last?.state)}`,
    );
  }
}

/**
 * One user flow, run against the platform in REFLEX_PLATFORM with fixtures/<fixtures>.json.
 * Fold the steps of a flow into one journey; split only when the fixtures differ.
 */
export function journey(title: string, opts: { fixtures: string; timeoutMs?: number }, fn: (app: App) => Promise<void>) {
  test(
    title,
    async () => {
      const session = Session.start(process.env.REFLEX_PLATFORM ?? "web", opts.fixtures);
      try {
        await fn(new App(session));
      } finally {
        session.close();
      }
    },
    opts.timeoutMs ?? 30_000,
  );
}
```

## An example: `journeys/counter.test.ts`

```ts
import { journey } from "./sdk";

journey("counting, saving and not going below zero", { fixtures: "counter-saves" }, async (app) => {
  await app.precondition("Counter", (s) => s.count === 0 && s.canDecrement === false);
  await app.act("Decrement", undefined, (s) => s.count === 0); // nothing happens at zero
  await app.act("Increment", undefined, (s) => s.count === 1 && s.canDecrement);
  await app.act("SetCount", { count: 5 }, (s) => s.count === 5);
  await app.act("Save", undefined, (s) => s.saving === false && s.error === null);
});

journey("a relaunch starts a fresh counter (the Counter keeps nothing)", { fixtures: "counter-saves" }, async (app) => {
  await app.act("Increment", undefined, (s) => s.count === 1);
  await app.restart();
  await app.precondition("Counter", (s) => s.count === 0);
});

journey("a failed save says so", { fixtures: "counter-save-fails" }, async (app) => {
  await app.precondition("Counter");
  await app.act("Increment");
  await app.act("Save", undefined, (s) => s.saving === false && s.error === "Couldn't save. Try again.");
});
```

## Fixtures: `journeys/fixtures/counter-saves.json` and `journeys/fixtures/counter-save-fails.json`

```json
{ "http": [{ "method": "PUT", "path": "/counter", "status": 200, "body": {} }] }
```

```json
{ "http": [{ "method": "PUT", "path": "/counter", "status": 500, "body": { "error": "unavailable" } }] }
```
