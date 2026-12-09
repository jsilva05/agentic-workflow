import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { QaKind, RestartStage, Reviewer, Track } from "./ask.js";
import { ClientId } from "./config.js";

/**
 * Deliverables are Markdown with a YAML header. The header is the part the
 * orchestrator acts on; the body is for the next role and for you.
 */

/** Header of `tech-note.md`, written by the Architect. */
export const TechNoteHeader = z.object({
  title: z.string().min(1).max(80),
  track: Track,
  /** Clients this ask touches. Others in the project are left out of the ask. */
  clients: z.array(ClientId).min(1),
  /**
   * Only when the Architect updates the note for a change (iteration 2+): the earliest
   * stage each client must redo. A client missing here redoes everything after intake.
   */
  restartFrom: z.record(ClientId, RestartStage).optional(),
  /**
   * false while the Architect drafts it with the user, true once they agree. The orchestrator
   * ends the Architect's session on its own once it's true. Absent (older notes): treated as agreed.
   */
  approved: z.boolean().optional(),
});
export type TechNoteHeader = z.infer<typeof TechNoteHeader>;

/** Split `---\nyaml\n---\nbody` and validate the header. */
export function parseDeliverable<T extends z.ZodType>(text: string, header: T): { header: z.infer<T>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) throw new Error("missing YAML header (a block between --- lines at the top)");
  let yaml: unknown;
  try {
    yaml = parseYaml(match[1] ?? "");
  } catch (e) {
    // Name the cause the roles can act on: unquoted text with `:`, `#` or backticks breaks YAML.
    throw new Error(`header is not valid YAML (put text values in double quotes): ${(e as Error).message}`);
  }
  const parsed = header.safeParse(yaml);
  if (!parsed.success) throw new Error(`invalid header: ${z.prettifyError(parsed.error)}`);
  return { header: parsed.data, body: match[2] ?? "" };
}

/** Header of `<client>/design/design.md`, written by the Designer once the user approves. */
export const DesignHeader = z.object({
  client: ClientId,
  /** Only an approved design moves the ask on. */
  approved: z.literal(true),
  /** Mockup files in the design folder, relative to it. */
  mockups: z.array(z.string()).default([]),
});
export type DesignHeader = z.infer<typeof DesignHeader>;

/** Header of `<client>/implementation-detail.md`, written by the Tech Analyst. */
export const ImplementationDetailHeader = z.object({
  client: ClientId,
  /** Number of numbered steps in the plan. */
  steps: z.number().int().min(1),
});
export type ImplementationDetailHeader = z.infer<typeof ImplementationDetailHeader>;

/** Header of `journeys.md`, written by QA once per ask before any client is planned. Paths are relative to the project root. */
export const JourneysHeader = z.object({
  /** Screen contract files written or changed, e.g. contract/ShareDialog.json. */
  contracts: z.array(z.string()).default([]),
  /** Journey test files written or changed, e.g. journeys/share.test.ts. */
  journeys: z.array(z.string()).min(1),
  /** Fixture files written or changed. */
  fixtures: z.array(z.string()).default([]),
});
export type JourneysHeader = z.infer<typeof JourneysHeader>;

/** Header of `<client>/dev/round-N.md`, written by the Developer after each round. */
export const DevReportHeader = z.object({
  client: ClientId,
  round: z.number().int().min(1),
  status: z.enum(["done", "blocked"]),
  /** Files changed, relative to the project root. */
  filesChanged: z.array(z.string()).default([]),
  /** Why the Developer could not finish; required when status is blocked. */
  blockers: z.array(z.string()).default([]),
});
export type DevReportHeader = z.infer<typeof DevReportHeader>;

/** Header of `<client>/reviews/round-N-reviewer-X.md`. */
export const ReviewHeader = z
  .object({
    client: ClientId,
    round: z.number().int().min(1),
    reviewer: Reviewer,
    verdict: z.enum(["pass", "changes_requested"]),
    /** Findings the Developer must fix before the ask can move on. */
    blocking: z.number().int().min(0),
  })
  .refine((h) => (h.verdict === "pass") === (h.blocking === 0), "verdict must be pass exactly when blocking is 0");
export type ReviewHeader = z.infer<typeof ReviewHeader>;

/** Header of `<client>/qa/round-N-<kind>.md`. */
export const QaHeader = z
  .object({
    client: ClientId,
    round: z.number().int().min(1),
    kind: QaKind,
    verdict: z.enum(["pass", "fail"]),
    blocking: z.number().int().min(0),
    /** Test files added or changed, relative to the project root (automation QA). */
    testsAdded: z.array(z.string()).default([]),
  })
  .refine((h) => (h.verdict === "pass") === (h.blocking === 0), "verdict must be pass exactly when blocking is 0");
export type QaHeader = z.infer<typeof QaHeader>;

/** Read just the verdict of a review or QA report, or undefined if it's missing or unreadable. */
export function readVerdict(text: string): "pass" | "fail" | undefined {
  try {
    const { header } = parseDeliverable(text, z.object({ verdict: z.string() }).loose());
    return header.verdict === "pass" ? "pass" : "fail";
  } catch {
    return undefined;
  }
}
