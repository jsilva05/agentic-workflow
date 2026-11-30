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
