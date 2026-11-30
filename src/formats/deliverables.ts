import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { Track } from "./ask.js";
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
});
export type TechNoteHeader = z.infer<typeof TechNoteHeader>;

/** Split `---\nyaml\n---\nbody` and validate the header. */
export function parseDeliverable<T extends z.ZodType>(text: string, header: T): { header: z.infer<T>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) throw new Error("missing YAML header (a block between --- lines at the top)");
  const parsed = header.safeParse(parseYaml(match[1] ?? ""));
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
