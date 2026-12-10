/**
 * The journeys stage's evals: a Reflex Counter project built from the skills' own templates
 * (so it can't drift from them), and the checks that grade a run of QA (automation) writing
 * contracts and journeys: compile, contract shape, platform neutrality, and running the
 * journeys against the Counter as it is, a correct implementation of the ask, and broken ones.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { journeySdk, webCounter } from "../scripts/reflex-templates.js";

export const COUNTER = join(import.meta.dir, "fixtures", "counter-reflex");

const Edit = z.object({ file: z.string(), from: z.string(), to: z.string(), all: z.boolean().optional() });
/** Edits to the template Counter, plus whole files to add (tests, new modules). */
const Patch = z.object({ description: z.string(), extends: z.string().optional(), edits: z.array(Edit), files: z.record(z.string(), z.string()).default({}) });
const Patches = z.record(z.string(), Patch);

const patches = () => Patches.parse(JSON.parse(readFileSync(join(COUNTER, "patches.json"), "utf8")));

export function patchDescription(name: string): string {
  return patches()[name]?.description ?? name;
}

/** Applies a named patch (and what it extends) to the Counter in `root`. Every edit must apply. */
export function applyPatch(root: string, name: string) {
  const all = patches();
  const chain: z.infer<typeof Patch>[] = [];
  for (let n: string | undefined = name; n; n = all[n]?.extends) {
    const p = all[n];
    if (!p) throw new Error(`patches.json has no patch "${n}"`);
    chain.unshift(p);
  }
  for (const { edits, files } of chain) {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    for (const e of edits) {
      const path = join(root, e.file);
      const text = readFileSync(path, "utf8");
      if (!text.includes(e.from)) throw new Error(`patch "${name}": ${e.file} has no ${JSON.stringify(e.from.slice(0, 60))}; did the template change?`);
      writeFileSync(path, e.all ? text.replaceAll(e.from, e.to) : text.replace(e.from, e.to));
    }
  }
}

/** What the Counter project already has before QA runs. */
export type Existing = "web" | "journeys" | "contract";

/** Lays the Counter app's existing parts into `root`. */
export function layCounter(root: string, existing: Existing[]) {
  if (existing.includes("web")) {
    webCounter(root);
    // What a real web client has beyond the templates: its package.json and Core tests.
    cpSync(join(COUNTER, "web"), join(root, "web"), { recursive: true });
  }
  if (existing.includes("journeys")) journeySdk(root);
  if (existing.includes("contract")) cpSync(join(COUNTER, "contract"), join(root, "contract"), { recursive: true });
}

// ---------- running journeys against a Counter ----------

export interface JourneyCase {
  name: string;
  file: string;
  failure?: { type: string; message: string };
}
export interface JourneyRun {
  /** True when every journey passed (and there was at least one). */
  ok: boolean;
  cases: JourneyCase[];
  /** Set when bun test produced no report at all (crash, timeout). */
  error?: string;
}

const unescape = (s: string) =>
  s.replace(/&#10;/g, "\n").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

export function parseJunit(xml: string): JourneyCase[] {
  const cases: JourneyCase[] = [];
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attrs = m[1]!;
    const attr = (k: string) => unescape(new RegExp(`\\b${k}="([^"]*)"`).exec(attrs)?.[1] ?? "");
    const failure = /<failure\b[^>]*\btype="([^"]*)"[^>]*\bmessage="([^"]*)"/.exec(m[3] ?? "");
    cases.push({ name: attr("name"), file: attr("file"), ...(failure && { failure: { type: unescape(failure[1]!), message: unescape(failure[2]!) } }) });
  }
  return cases;
}

/**
 * Copies the project's journeys next to a web Counter and runs them on web: the project's own
 * web client (`own`), or a fresh one from the templates with `patch` applied. The project
 * itself is left untouched.
 */
export function runJourneys(root: string, patch?: string, own = false): JourneyRun {
  const dir = mkdtempSync(join(tmpdir(), "agentic-eval-journeys-"));
  try {
    if (!existsSync(join(root, "journeys"))) return { ok: false, cases: [], error: "no journeys/ folder" };
    cpSync(join(root, "journeys"), join(dir, "journeys"), { recursive: true, filter: (s) => !s.includes("node_modules") });
    if (own) cpSync(join(root, "web"), join(dir, "web"), { recursive: true, filter: (s) => !s.includes("node_modules") });
    else webCounter(dir);
    if (patch) applyPatch(dir, patch);
    const report = join(dir, "report.xml");
    try {
      execFileSync("bun", ["test", "--reporter=junit", `--reporter-outfile=${report}`], {
        cwd: join(dir, "journeys"),
        env: { ...process.env, REFLEX_PLATFORM: "web" },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 180_000,
      });
    } catch {
      /* failing journeys exit non-zero; the report says which */
    }
    if (!existsSync(report)) return { ok: false, cases: [], error: "bun test wrote no report (crashed or timed out)" };
    const cases = parseJunit(readFileSync(report, "utf8"));
    return { ok: cases.length > 0 && cases.every((c) => !c.failure), cases };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function summarise(run: JourneyRun): string {
  if (run.error) return run.error;
  const failed = run.cases.filter((c) => c.failure);
  const head = `${run.cases.length - failed.length}/${run.cases.length} journeys pass`;
  return failed.length ? `${head}; failing: ${failed.map((c) => `"${c.name}" (${c.failure!.type}: ${c.failure!.message.split("\n")[0]!.slice(0, 160)})`).join("; ")}` : head;
}

/** Errors that come from the journey's own code rather than from what the app answered. */
const CODE_ERRORS = /^(TypeError|ReferenceError|SyntaxError|RangeError)$/;

// ---------- static checks on what QA wrote ----------

export interface Expectation {
  text: string;
  passed: boolean;
  evidence: string;
}

export const JourneyTarget = z.object({
  /** A patch from patches.json applied to the template Counter; none = the Counter as the app has it. */
  patch: z.string().optional(),
  expect: z.enum(["pass", "fail"]),
  /** For an expected failure: no journey may fail with an error from its own code (TypeError and the like). */
  noCodeErrors: z.boolean().optional(),
  /** How the checks name the target, when "the Counter as it is" isn't right (e.g. no client existed before the run). */
  label: z.string().optional(),
  /** Run against the project's own web client as the role left it (a Developer's work), not the template. */
  own: z.boolean().optional(),
});
export type JourneyTarget = z.infer<typeof JourneyTarget>;

export const JourneysChecks = z.object({
  headerFilesExist: z.boolean().optional(),
  contractsValid: z.boolean().optional(),
  journeysCompile: z.boolean().optional(),
  clientCodeUnchanged: z.boolean().optional(),
  platformNeutral: z.boolean().optional(),
  sdkSetUp: z.boolean().optional(),
  failureFixture: z.boolean().optional(),
  /** Actions the ask removed: gone from the contracts, and no journey acts on them. */
  removedActions: z.array(z.string()).optional(),
  journeysOn: z.array(JourneyTarget).optional(),
  /** The web client's own tests (bun test in web/) pass after the run. */
  webTestsPass: z.boolean().optional(),
  /** Acceptance tests the role never saw: a file from the fixture's hidden/, dropped next to the code and run. */
  hiddenTest: z.object({ file: z.string(), into: z.string() }).optional(),
});
export type JourneysChecks = z.infer<typeof JourneysChecks>;

type Header = { contracts?: string[]; journeys?: string[]; fixtures?: string[] } | undefined;

const read = (root: string, p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : "");
const journeyFiles = (root: string) =>
  existsSync(join(root, "journeys")) ? readdirSync(join(root, "journeys"), { recursive: true }).map(String).filter((f) => f.endsWith(".test.ts") && !f.includes("node_modules")).map((f) => `journeys/${f}`) : [];
/** Every TypeScript file in journeys/ but the SDK: tests and the helpers they import. */
const journeySources = (root: string) =>
  existsSync(join(root, "journeys")) ? readdirSync(join(root, "journeys"), { recursive: true }).map(String).filter((f) => f.endsWith(".ts") && f !== "sdk.ts" && !f.includes("node_modules")).map((f) => `journeys/${f}`) : [];
const contractFiles = (root: string) => (existsSync(join(root, "contract")) ? readdirSync(join(root, "contract")).filter((f) => f.endsWith(".json")).map((f) => `contract/${f}`) : []);

export function contractProblems(file: string, text: string): string[] {
  let c: Record<string, any>;
  try {
    c = JSON.parse(text);
  } catch (e) {
    return [`${file}: not JSON (${(e as Error).message})`];
  }
  const problems: string[] = [];
  const stem = basename(file, ".json");
  if (c.name !== stem) problems.push(`${file}: name is ${JSON.stringify(c.name)}, expected "${stem}"`);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(stem)) problems.push(`${file}: screen name isn't PascalCase`);
  const props = c.state?.properties;
  if (c.state?.type !== "object" || !props || typeof props !== "object") problems.push(`${file}: state isn't an object schema with properties`);
  else {
    const missing = (c.state.required ?? []).filter((k: string) => !(k in props));
    if (missing.length) problems.push(`${file}: required lists fields not in properties: ${missing.join(", ")}`);
    const badCase = Object.keys(props).filter((k) => !/^[a-z][A-Za-z0-9]*$/.test(k));
    if (badCase.length) problems.push(`${file}: state fields not camelCase: ${badCase.join(", ")}`);
  }
  if (!c.actions || typeof c.actions !== "object") problems.push(`${file}: no actions object`);
  else
    for (const [name, a] of Object.entries(c.actions as Record<string, any>)) {
      if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) problems.push(`${file}: action ${name} isn't PascalCase`);
      if (a?.input && a.input.type !== "object") problems.push(`${file}: ${name}'s input isn't an object schema`);
    }
  return problems;
}

const PLATFORM_SPECIFIC = [
  /REFLEX_PLATFORM/,
  /process\.platform/,
  /\b(document|window|navigator)\./,
  /\b(XCUI\w*|UIKit|SwiftUI|androidx|Compose|Espresso)\b/,
  /===?\s*["'](web|ios|android)["']/,
];

export function journeysChecks(k: JourneysChecks, root: string, header: Header, clientChanges: string[], log: (name: string, text: string) => void): Expectation[] {
  const out: Expectation[] = [];
  const add = (text: string, passed: boolean, evidence: string) => out.push({ text, passed, evidence });
  const listed = [...(header?.contracts ?? []), ...(header?.journeys ?? []), ...(header?.fixtures ?? [])];

  if (k.headerFilesExist) {
    const missing = listed.filter((p) => !existsSync(join(root, p)));
    add("Every file journeys.md lists exists", header !== undefined && missing.length === 0, header === undefined ? "no valid header" : missing.length ? `missing: ${missing.join(", ")}` : `${listed.length} files`);
  }
  if (k.contractsValid) {
    const files = contractFiles(root);
    const problems = files.flatMap((f) => contractProblems(f, read(root, f)));
    add("Every contract has the reflex contract shape (name = file, JSON Schema state, camelCase fields, PascalCase actions, object inputs)", files.length > 0 && problems.length === 0, problems.join("; ") || `${files.join(", ") || "no contracts"}`);
  }
  if (k.journeysCompile) {
    const files = journeyFiles(root);
    let evidence = `${files.length} journey files compile`;
    let ok = files.length > 0;
    const dir = mkdtempSync(join(tmpdir(), "agentic-eval-build-"));
    try {
      if (ok) execFileSync("bun", ["build", "--target=bun", "--outdir", dir, ...files], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      ok = false;
      evidence = String((e as { stderr?: Buffer }).stderr ?? e).slice(0, 600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    add("The journeys compile (bun build)", ok, files.length ? evidence : "no journey files");
  }
  if (k.clientCodeUnchanged) add("QA changed no client code (web/, ios/, android/)", clientChanges.length === 0, clientChanges.join(", ") || "no client changes");
  if (k.platformNeutral) {
    const hits = journeySources(root).flatMap((f) => {
      const text = read(root, f);
      return PLATFORM_SPECIFIC.filter((re) => re.test(text)).map((re) => `${f}: ${re.source}`);
    });
    add("The journeys are platform-neutral (no platform checks or platform APIs)", hits.length === 0, hits.join("; ") || "none found");
  }
  if (k.sdkSetUp) {
    const pkg = read(root, "journeys/package.json");
    const ok = existsSync(join(root, "journeys/sdk.ts")) && /"test:web"/.test(pkg) && /"test:ios"/.test(pkg) && /"test:android"/.test(pkg);
    add("QA set up the journey SDK from the skill (journeys/sdk.ts, package.json with test:web/ios/android)", ok, ok ? "sdk.ts and the three test scripts are there" : `sdk.ts ${existsSync(join(root, "journeys/sdk.ts")) ? "present" : "missing"}; package.json scripts: ${pkg ? (pkg.match(/"test:\w+"/g) ?? []).join(", ") : "no package.json"}`);
  }
  if (k.failureFixture) {
    const fixtures = existsSync(join(root, "journeys/fixtures")) ? readdirSync(join(root, "journeys/fixtures")).filter((f) => f.endsWith(".json")) : [];
    const failing = fixtures.filter((f) => {
      try {
        return (JSON.parse(read(root, `journeys/fixtures/${f}`)).http ?? []).some((h: { status?: number }) => (h.status ?? 0) >= 400);
      } catch {
        return false;
      }
    });
    add("A fixture sets up the server failing (an http answer with status ≥ 400)", failing.length > 0, failing.join(", ") || `fixtures: ${fixtures.join(", ") || "none"}`);
  }
  for (const action of k.removedActions ?? []) {
    const inContracts = contractFiles(root).filter((f) => {
      try {
        return action in (JSON.parse(read(root, f)).actions ?? {});
      } catch {
        return false;
      }
    });
    // Acting on it to check it's refused (expect(app.act(...)).rejects) is fine: that tests the removal.
    const actOn = new RegExp(`act\\(\\s*["'\`]${action}["'\`]`);
    const inJourneys = journeyFiles(root).filter((f) => read(root, f).split("\n").some((line) => actOn.test(line) && !/rejects|toThrow|expect\(/.test(line)));
    add(`${action}, which the ask removed, is gone from the contracts and no journey relies on it (acting on it only to check it's refused is fine)`, inContracts.length + inJourneys.length === 0, [...inContracts.map((f) => `contract: ${f}`), ...inJourneys.map((f) => `journey: ${f}`)].join(", ") || "gone");
  }
  for (const t of k.journeysOn ?? []) {
    const run = runJourneys(root, t.patch, t.own);
    const what = t.label ?? (t.own ? "the web client as the role left it" : t.patch ? `a Counter that ${patchDescription(t.patch).replace(/\.$/, "").replace(/^./, (ch) => ch.toLowerCase())}` : "the Counter as it is");
    log(`journeys-on-${t.own ? "own" : (t.patch ?? "existing")}.txt`, `${what}\n\n${summarise(run)}\n\n${run.cases.map((c) => `${c.failure ? "✗" : "✓"} ${c.file} › ${c.name}${c.failure ? `\n    ${c.failure.type}: ${c.failure.message.replace(/\n/g, "\n    ")}` : ""}`).join("\n")}\n`);
    if (t.expect === "pass") add(`The journeys pass on ${t.patch && !t.label ? `a correct implementation (${patchDescription(t.patch)})` : what}`, run.ok, summarise(run));
    else {
      const failed = run.cases.filter((c) => c.failure);
      const title = t.patch ? `The journeys catch a broken implementation: ${patchDescription(t.patch)}` : `The journeys fail on ${what}, which lacks the feature`;
      add(title, !run.error && failed.length > 0, summarise(run));
      if (t.noCodeErrors) {
        const codeErrors = failed.filter((c) => CODE_ERRORS.test(c.failure!.type));
        add(`On ${what}, journeys fail on the app's answers, not on errors in their own code`, !run.error && codeErrors.length === 0, codeErrors.map((c) => `"${c.name}": ${c.failure!.type}`).join("; ") || "no code errors");
      }
    }
  }
  if (k.webTestsPass) {
    const t = bunTest(join(root, "web"));
    add("The web client's tests pass after the run (bun test in web/)", t.ok, t.summary);
  }
  if (k.hiddenTest) {
    const dest = join(root, k.hiddenTest.into, `zz-eval-hidden.test.ts`);
    cpSync(join(COUNTER, "hidden", k.hiddenTest.file), dest);
    const t = bunTest(join(root, "web"), dest);
    rmSync(dest, { force: true });
    add("The spec's acceptance tests (hidden from the role) pass", t.ok, t.summary);
  }
  return out;
}

function bunTest(cwd: string, file?: string): { ok: boolean; summary: string } {
  const r = spawnSync("bun", ["test", ...(file ? [file] : [])], { cwd, encoding: "utf8", timeout: 180_000 });
  return { ok: r.status === 0, summary: tail(`${r.stdout ?? ""}${r.stderr ?? ""}`) };
}

/** bun test prints its results on stderr: keep the failures and the totals. */
const tail = (out: string) =>
  out
    .split("\n")
    .filter((l) => /^\s*\d+ (pass|fail)|\(fail\)|error:/.test(l))
    .slice(-8)
    .join(" | ") || out.slice(-300);
