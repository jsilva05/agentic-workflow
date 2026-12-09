import { z } from "zod";
import { Effort, Model, RoleId } from "./roles.js";

/** A client id is the name of a client plugin: "android", "ios", "web", later "mac", "watch"... */
export const ClientId = z.string().regex(/^[a-z][a-z0-9-]*$/, "lowercase letters, digits and dashes");
export type ClientId = z.infer<typeof ClientId>;

export const ClientConfig = z.object({
  /** Folder of this client's code, relative to the project root. */
  path: z.string().min(1),
  /**
   * Extra commands this client's roles may run without approval, added to the
   * client plugin's own list, in Claude Code's permission rule syntax, e.g. "Bash(make *)".
   */
  allowedTools: z.array(z.string().min(1)).optional(),
});

/**
 * `.agentic/config.json` in each project. Everything project-specific lives here
 * (or elsewhere in `.agentic/`), never in the toolkit.
 */
export const ProjectConfig = z.object({
  /** Toolkit version this project expects, e.g. "0.1.0". */
  toolkitVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  name: z.string().min(1),
  clients: z
    .record(ClientId, ClientConfig)
    .refine((c) => Object.keys(c).length > 0, "enable at least one client"),
  /** Per-role model overrides on top of DEFAULT_MODELS. */
  models: z.partialRecord(RoleId, Model).default({}),
  /** Per-role effort overrides on top of DEFAULT_EFFORTS. */
  efforts: z.partialRecord(RoleId, Effort).default({}),
  loops: z
    .object({
      /** Developer rounds (each followed by review and QA) before the ask escalates to the user. */
      maxRounds: z.number().int().min(1).max(10).default(3),
    })
    .default({ maxRounds: 3 }),
  review: z
    .object({
      /** When reviewer B runs besides reviewer A. Default keeps Pro usage down. */
      /**
       * single: one reviewer covering correctness and how the code is built (the default; about half
       * the cost of two). pair: Reviewer A (correctness) and Reviewer B (design), independently.
       */
      mode: z.enum(["single", "pair"]).default("single"),
      /** In pair mode: when reviewer B runs besides reviewer A. */
      secondReviewer: z.enum(["full-track", "always", "never"]).default("full-track"),
    })
    .default({ mode: "single", secondReviewer: "full-track" }),
  qa: z
    .object({
      /** Exploratory QA per client, after review. It walks the app through the CLI (no device), so it's on by default. */
      exploratory: z.boolean().default(true),
    })
    .default({ exploratory: true }),
});
export type ProjectConfig = z.infer<typeof ProjectConfig>;

/** Files and folders inside a project's `.agentic/` directory. */
export const AGENTIC_DIR = ".agentic";
export const CONFIG_FILE = "config.json";
export const OVERVIEW_FILE = "overview.md";
export const ROLE_OVERRIDES_DIR = "roles";
