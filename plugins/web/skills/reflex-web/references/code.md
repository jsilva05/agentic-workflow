# Reflex web templates

Copy these shapes; keep names. The example screen is `Counter`, the smallest thing with state, a rule and an input.

## `web/core/src/reflex/ViewModel.ts`

```ts
/** Effects run outside update and send messages back. They're the only place services are called. */
export type Effect<M> = (send: (message: M) => void) => Promise<void> | void;

export type Wrapped<A, M> = { type: "viewAction"; action: A } | M;

/**
 * The base every ViewModel extends. State changes only in update; views and the CLI
 * only read state and call send.
 */
export abstract class ViewModel<S, A, M = never> {
  private listeners = new Set<() => void>();
  private running = 0;
  private idle: (() => void)[] = [];

  constructor(private current: S) {}

  get state(): S {
    return this.current;
  }

  send(action: A): void {
    this.dispatch({ type: "viewAction", action });
  }

  protected abstract update(state: S, message: Wrapped<A, M>): [S, Effect<Wrapped<A, M>>[]];

  private dispatch(message: Wrapped<A, M>): void {
    const [next, effects] = this.update(this.current, message);
    if (next !== this.current) {
      this.current = next;
      for (const l of this.listeners) l();
    }
    for (const effect of effects) this.run(effect);
  }

  private async run(effect: Effect<Wrapped<A, M>>): Promise<void> {
    this.running++;
    try {
      await effect((m) => this.dispatch(m));
    } finally {
      if (--this.running === 0) this.idle.splice(0).forEach((resolve) => resolve());
    }
  }

  /** For useSyncExternalStore and the CLI. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Resolves when no effect is running (the CLI's `settle`). */
  settled(): Promise<void> {
    return this.running === 0 ? Promise.resolve() : new Promise((resolve) => this.idle.push(resolve));
  }
}
```

## `web/core/src/reflex/Node.ts`

```ts
export type JsonSchema = { type: string | string[]; properties?: Record<string, JsonSchema>; required?: string[]; [k: string]: unknown };

export interface NodeAction {
  name: string;
  input?: JsonSchema;
  /** Decodes and validates the CLI's input, then calls send. Throws with a field name on bad input. */
  run(input: unknown): void;
}

export interface IntrospectionNode {
  name: string;
  state(): unknown;
  actions(): NodeAction[];
  child(): IntrospectionNode | undefined;
  /** Actions this container lends to the focused node below it (e.g. GoBack). */
  lends?(): NodeAction[];
  /** Resolves when this node's ViewModel (and children) have no effect running. */
  settled(): Promise<void>;
}

/** Small input checks for action inputs; throws Error("quantity: expected integer"). */
export function integerField(input: unknown, key: string): number {
  const v = (input as Record<string, unknown> | null)?.[key];
  if (typeof v !== "number" || !Number.isInteger(v)) throw new Error(`${key}: expected integer`);
  return v;
}
```

## A screen: `web/core/src/screens/counter/CounterViewModel.ts`

```ts
import { ViewModel, type Effect, type Wrapped } from "../../reflex/ViewModel";
import type { CounterStore } from "../../services/CounterStore";

export interface CounterState {
  count: number;
  canDecrement: boolean;
  saving: boolean;
  error: string | null;
}

export type CounterAction =
  | { type: "Increment" }
  | { type: "Decrement" }
  | { type: "SetCount"; count: number }
  | { type: "Save" };

type CounterMessage = { type: "saved" } | { type: "saveFailed"; reason: string };

const initial = (count: number): CounterState => ({ count, canDecrement: count > 0, saving: false, error: null });

/** A new count and what derives from it. Only that: a save in flight keeps `saving` until it answers. */
const counted = (s: CounterState, count: number): CounterState => ({ ...s, count, canDecrement: count > 0, error: null });

export class CounterViewModel extends ViewModel<CounterState, CounterAction, CounterMessage> {
  constructor(private readonly store: CounterStore, start = 0) {
    super(initial(start));
  }

  protected update(s: CounterState, m: Wrapped<CounterAction, CounterMessage>): [CounterState, Effect<Wrapped<CounterAction, CounterMessage>>[]] {
    switch (m.type) {
      case "viewAction": {
        const a = m.action;
        switch (a.type) {
          case "Increment": return [counted(s, s.count + 1), []];
          case "Decrement": return s.canDecrement ? [counted(s, s.count - 1), []] : [s, []];
          case "SetCount": return a.count < 0 ? [{ ...s, error: "Count can't be negative" }, []] : [counted(s, a.count), []];
          case "Save": {
            const count = s.count;
            const save: Effect<Wrapped<CounterAction, CounterMessage>> = async (send) => {
              try {
                await this.store.save(count);
                send({ type: "saved" });
              } catch (e) {
                send({ type: "saveFailed", reason: (e as Error).message });
              }
            };
            return [{ ...s, saving: true, error: null }, [save]];
          }
          default: return assertNever(a);
        }
      }
      case "saved": return [{ ...s, saving: false }, []];
      case "saveFailed": return [{ ...s, saving: false, error: "Couldn't save. Try again." }, []];
      default: return assertNever(m);
    }
  }
}

function assertNever(x: never): never {
  throw new Error(`Unhandled: ${JSON.stringify(x)}`);
}
```

## Its node: `web/core/src/screens/counter/CounterNode.ts`

```ts
import { integerField, type IntrospectionNode } from "../../reflex/Node";
import type { CounterViewModel } from "./CounterViewModel";

/** Every action, always, no conditionals: whether Decrement does anything is the ViewModel's call. */
export function counterNode(vm: CounterViewModel): IntrospectionNode {
  return {
    name: "Counter",
    state: () => vm.state,
    actions: () => [
      { name: "Increment", run: () => vm.send({ type: "Increment" }) },
      { name: "Decrement", run: () => vm.send({ type: "Decrement" }) },
      {
        name: "SetCount",
        input: { type: "object", properties: { count: { type: "integer" } }, required: ["count"] },
        run: (input) => vm.send({ type: "SetCount", count: integerField(input, "count") }),
      },
      { name: "Save", run: () => vm.send({ type: "Save" }) },
    ],
    child: () => undefined,
    settled: () => vm.settled(),
  };
}
```

## Services: `web/core/src/services/`

```ts
// CounterStore.ts: an app service, behind an interface
export interface CounterStore {
  save(count: number): Promise<void>;
}
```

```ts
// HttpClient.ts: the only way Core reaches the network
export interface HttpClient {
  request(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
}
```
A real `CounterStore` in Core is written against `HttpClient`, so the CLI swaps only the `HttpClient` and everything above it is real code:

```ts
// HttpCounterStore.ts
import type { CounterStore } from "./CounterStore";
import type { HttpClient } from "./HttpClient";

export class HttpCounterStore implements CounterStore {
  constructor(private readonly http: HttpClient) {}
  async save(count: number): Promise<void> {
    const res = await this.http.request("PUT", "/counter", { count });
    if (res.status >= 400) throw new Error(`save failed: ${res.status}`);
  }
}
```

## Navigation and the root: `web/core/src/reflex/Stack.ts`, `web/core/src/AppRoot.ts`

```ts
import type { IntrospectionNode } from "./Node";

/** A stack navigator: its state is the list of routes; the top one is focused. */
export class Stack {
  private routes: IntrospectionNode[] = [];
  private listeners = new Set<() => void>();

  constructor(first: IntrospectionNode) {
    this.routes = [first];
  }
  push(node: IntrospectionNode) {
    this.routes = [...this.routes, node];
    this.listeners.forEach((l) => l());
  }
  pop() {
    if (this.routes.length > 1) this.routes = this.routes.slice(0, -1);
    this.listeners.forEach((l) => l());
  }
  get top(): IntrospectionNode {
    return this.routes.at(-1)!;
  }
  subscribe(l: () => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  node(): IntrospectionNode {
    return {
      name: "Stack",
      state: () => ({ routes: this.routes.map((r) => r.name) }),
      actions: () => [],
      lends: () => [{ name: "GoBack", run: () => this.pop() }],
      child: () => this.top,
      settled: () => this.top.settled(),
    };
  }
}
```

```ts
import { Stack } from "./reflex/Stack";
import type { IntrospectionNode } from "./reflex/Node";
import { CounterViewModel } from "./screens/counter/CounterViewModel";
import { counterNode } from "./screens/counter/CounterNode";
import type { HttpClient } from "./services/HttpClient";
import { HttpCounterStore } from "./services/HttpCounterStore";

export interface Platform {
  http: HttpClient;
}

/** Owns the services and the navigation. The web app and the CLI are hosts that construct it. */
export class AppRoot {
  readonly stack: Stack;
  constructor(platform: Platform) {
    this.stack = new Stack(counterNode(new CounterViewModel(new HttpCounterStore(platform.http))));
  }
  node(): IntrospectionNode {
    return { name: "App", state: () => ({}), actions: () => [], child: () => this.stack.node(), settled: () => this.stack.node().settled() };
  }
}
```

## The CLI host: `web/cli/main.ts`

```ts
import { readFileSync } from "node:fs";
import { AppRoot } from "../core/src/AppRoot";
import type { IntrospectionNode, NodeAction } from "../core/src/reflex/Node";
import { FixtureHttp } from "./fixtures/FixtureHttp";

const at = process.argv.indexOf("--fixtures");
const text = at >= 0 ? readFileSync(process.argv[at + 1]!, "utf8") : "";
const fixtures = text.trim() ? JSON.parse(text) : {};
const http = new FixtureHttp(fixtures.http ?? []);
// `restart` builds a new root on the same fixture services: stored data survives, like a relaunch.
const launch = () => new AppRoot({ http });
let root = launch();

const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
const view = (n: IntrospectionNode) => ({
  name: n.name,
  state: n.state(),
  actions: n.actions().map(({ name, input }) => (input ? { name, input } : { name })),
});

function focus() {
  const path: IntrospectionNode[] = [];
  for (let n: IntrospectionNode | undefined = root.node(); n; n = n.child()) path.push(n);
  const lent: (NodeAction & { from: string })[] = path.slice(0, -1).flatMap((p) => (p.lends?.() ?? []).map((a) => ({ ...a, from: p.name })));
  return { path, focused: path.at(-1)!, lent };
}

function respond(extra: object = {}) {
  const blocked = http.takeBlocked();
  if (blocked) return out({ ok: false, error: { code: "network_blocked", message: blocked } });
  const { path, focused, lent } = focus();
  out({ ok: true, path: path.map((p) => p.name), node: view(focused), lent: lent.map(({ name, from }) => ({ name, from })), ...extra });
}

const tree = (n: IntrospectionNode): object => ({ ...view(n), ...(n.child() ? { child: tree(n.child()!) } : {}) });

for await (const line of console) {
  if (!line.trim()) continue;
  const [cmd, action, ...rest] = line.trim().split(" ");
  try {
    if (cmd === "ls") respond();
    else if (cmd === "tree") out({ ok: true, tree: tree(root.node()) });
    else if (cmd === "settle") { await root.node().settled(); respond(); }
    else if (cmd === "restart") { root = launch(); respond(); }
    else if (cmd === "quit") break;
    else if (cmd === "do") {
      const { focused, lent } = focus();
      const all = [...focused.actions(), ...lent];
      const target = all.find((a) => a.name === action);
      if (!target) out({ ok: false, error: { code: "unknown_action", message: `${action} is not available on ${focused.name}`, available: all.map((a) => a.name) } });
      else {
        const input = rest.length ? JSON.parse(rest.join(" ")) : undefined;
        try { target.run(input); } catch (e) { out({ ok: false, error: { code: "invalid_input", message: (e as Error).message } }); continue; }
        respond();
      }
    } else out({ ok: false, error: { code: "unknown_command", message: `Unknown command: ${cmd}` } });
  } catch (e) {
    out({ ok: false, error: { code: "effect_failed", message: (e as Error).message } });
  }
}
```

## Fixture HTTP: `web/cli/fixtures/FixtureHttp.ts`

```ts
import type { HttpClient } from "../../core/src/services/HttpClient";

type Canned = { method: string; path: string; status: number; body: unknown };

/** Answers from the fixture file, in order; anything unmatched is a blocked network call. */
export class FixtureHttp implements HttpClient {
  private blocked: string | undefined;
  constructor(private readonly canned: Canned[]) {}
  async request(method: string, path: string) {
    const i = this.canned.findIndex((c) => c.method === method && c.path === path);
    if (i < 0) {
      this.blocked = `${method} ${path}`;
      throw new Error(`network blocked: ${method} ${path}`);
    }
    const [c] = this.canned.splice(i, 1);
    return { status: c!.status, body: c!.body };
  }
  takeBlocked() {
    const b = this.blocked;
    this.blocked = undefined;
    return b;
  }
}
```

## React: `web/app/src/reflex/useViewModel.ts` and a view

```ts
import { useSyncExternalStore } from "react";
import type { ViewModel } from "@app/core/src/reflex/ViewModel";

export function useViewModel<S, A>(vm: ViewModel<S, A, any>): [S, (a: A) => void] {
  const state = useSyncExternalStore((l) => vm.subscribe(l), () => vm.state);
  return [state, (a) => vm.send(a)];
}
```

```tsx
import type { CounterViewModel } from "@app/core/src/screens/counter/CounterViewModel";
import { useViewModel } from "../reflex/useViewModel";

export function CounterView({ vm }: { vm: CounterViewModel }) {
  const [s, send] = useViewModel(vm);
  return (
    <section aria-labelledby="counter-title">
      <h1 id="counter-title">Count: {s.count}</h1>
      <button onClick={() => send({ type: "Decrement" })} disabled={!s.canDecrement}>−</button>
      <button onClick={() => send({ type: "Increment" })}>+</button>
      <button onClick={() => send({ type: "Save" })} disabled={s.saving}>{s.saving ? "Saving…" : "Save"}</button>
      {s.error && <p role="alert">{s.error}</p>}
    </section>
  );
}
```
