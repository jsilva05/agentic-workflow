/**
 * Builds the Counter example from each Reflex platform skill's references/code.md (web, iOS,
 * Android), drives each CLI with the same commands, and checks they answer identically.
 * Then runs the journey SDK's example journeys (core skill, references/sdk.md) against each CLI.
 * It keeps the skills' templates honest: they must compile, agree on the protocol, and pass the same journeys.
 *
 *   bun scripts/check-reflex-templates.ts [web ios android]
 *
 * Needs Bun (web), Swift 6 (iOS: Command Line Tools are enough) and a JDK 21 + Gradle (Android).
 * Not run in CI: it needs macOS for Swift's Foundation.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "reflex-templates-"));
const platforms = process.argv.slice(2).length ? process.argv.slice(2) : ["web", "ios", "android"];

/** Writes every block whose section heading (or first comment line) names a file under `prefix`. */
function extract(skillCode: string, prefix: string, skip: RegExp, servicesDir: string) {
  const md = readFileSync(join(ROOT, skillCode), "utf8");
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
      mkdirSync(dirname(join(work, p)), { recursive: true });
      writeFileSync(join(work, p), b);
    }
  }
}

const sh = (cmd: string, args: string[], cwd = work, env = process.env) => execFileSync(cmd, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const javaEnv = { ...process.env, PATH: `/opt/homebrew/opt/openjdk@21/bin:${process.env.PATH}` };

const cli: Record<string, string[]> = {};
if (platforms.includes("web")) {
  extract("plugins/web/skills/reflex-web/references/code.md", "web/", /^React/, "web/core/src/services");
  cli.web = ["bun", join(work, "web/cli/main.ts")];
}
if (platforms.includes("ios")) {
  extract("plugins/ios/skills/reflex-ios/references/code.md", "ios/", /^SwiftUI/, "ios/Core/Sources/Services");
  mkdirSync(join(work, "ios/Core/Tests"), { recursive: true });
  writeFileSync(join(work, "ios/Core/Tests/CoreTests.swift"), "import Testing\n@testable import Core\n@Test @MainActor func increments() {\n  let vm = CounterViewModel(store: NoStore())\n  vm.send(.increment)\n  #expect(vm.state.count == 1)\n}\nstruct NoStore: CounterStore { func save(_ count: Int) async throws {} }\n");
  console.log("ios: swift build…");
  sh("swift", ["build", "-c", "release"], join(work, "ios"));
  // With only the Command Line Tools, the first `swift test` after a clean build can fail with
  // "plugin for module 'TestingMacros' not found"; the second, incremental, run works.
  try {
    sh("swift", ["test"], join(work, "ios"));
  } catch {
    sh("swift", ["test"], join(work, "ios"));
  }
  cli.ios = [join(work, "ios/.build/release/reflex")];
}
if (platforms.includes("android")) {
  extract("plugins/android/skills/reflex-android/references/code.md", "android/", /^Compose/, "android/core/src/main/kotlin/core/services");
  console.log("android: gradle installDist…");
  sh("gradle", ["wrapper", "-q"], join(work, "android"), javaEnv);
  sh("./gradlew", ["-q", ":cli:installDist"], join(work, "android"), javaEnv);
  cli.android = [join(work, "android/cli/build/install/cli/bin/cli")];
}

const fixture = join(work, "fixture.json");
writeFileSync(fixture, JSON.stringify({ http: [{ method: "PUT", path: "/counter", status: 200, body: {} }] }));
const empty = join(work, "empty.json");
writeFileSync(empty, "");
const script = ["ls", "do Decrement", "do Increment", 'do SetCount {"count": 5}', 'do SetCount {"count": "x"}', "do Checkout", "do Save", "settle", "do GoBack", "tree", "nope", "restart", "quit", ""].join("\n");
const failing = ["do Save", "settle", "ls", "quit", ""].join("\n");

/** Messages are free text; everything else must match exactly. */
const normalise = (out: string) =>
  out.trim().split("\n").map((l) => {
    const r = JSON.parse(l);
    if (r.error) delete r.error.message;
    return JSON.stringify(r, Object.keys(flatKeys(r)).sort());
  });
function flatKeys(o: unknown, acc: Record<string, true> = {}): Record<string, true> {
  if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { acc[k] = true; flatKeys(v, acc); }
  return acc;
}

const results: Record<string, { ok: string[]; failing: string }> = {};
for (const [p, [cmd, ...args]] of Object.entries(cli)) {
  const run = (input: string, f: string) => execFileSync(cmd!, [...args, "--fixtures", f], { input, encoding: "utf8", env: javaEnv });
  results[p] = { ok: normalise(run(script, fixture)), failing: run(failing, empty) };
}

let failed = false;
const [first, ...others] = Object.keys(results);
for (const p of Object.keys(results)) {
  if (!results[p]!.failing.includes('"network_blocked"')) { console.log(`✗ ${p}: an unfixtured request wasn't reported as network_blocked`); failed = true; }
  if (!results[p]!.failing.includes("Couldn't save")) { console.log(`✗ ${p}: the failed save didn't reach state`); failed = true; }
}
for (const p of others) {
  results[first!]!.ok.forEach((line, i) => {
    if (results[p]!.ok[i] !== line) { console.log(`✗ ${p} differs from ${first} on response ${i + 1}:\n  ${first}: ${line}\n  ${p}: ${results[p]!.ok[i]}`); failed = true; }
  });
}
// The journey SDK and the example journeys, run unchanged against every platform's CLI.
extract("plugins/core/skills/reflex/references/sdk.md", "journeys/", /^$/, "journeys");
for (const p of Object.keys(cli)) {
  try {
    const out = execFileSync("bun", ["test"], { cwd: join(work, "journeys"), env: { ...javaEnv, REFLEX_PLATFORM: p }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    void out;
    console.log(`✓ journeys pass on ${p}`);
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    console.log(`✗ journeys fail on ${p}:\n${(err.stdout ?? "") + (err.stderr ?? "")}`.slice(0, 3000));
    failed = true;
  }
}

console.log(failed ? "FAILED" : `✓ ${Object.keys(results).join(", ")}: built, ${results[first!]!.ok.length} responses identical, journeys pass everywhere (${work})`);
process.exit(failed ? 1 : 0);
