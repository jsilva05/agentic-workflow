import { z } from "zod";

/**
 * Every role the orchestrator can run. Client-specific roles (designer, analyst,
 * developer, reviewers, QA) are run once per enabled client.
 */
export const RoleId = z.enum([
  "architect",
  "designer",
  "analyst",
  "developer",
  "reviewer",
  "reviewer-a",
  "reviewer-b",
  "qa-automation",
  "qa-exploratory",
  "utility",
]);
export type RoleId = z.infer<typeof RoleId>;

/** Roles that talk to the user, so they run as interactive sessions. */
export const INTERACTIVE_ROLES: readonly RoleId[] = ["architect", "designer"];

/**
 * A model is either a Claude Code alias ("opus", "sonnet", "haiku")
 * or a full model id ("claude-sonnet-5-5").
 */
export const Model = z.union([
  z.enum(["opus", "sonnet", "haiku"]),
  z.string().regex(/^claude-[a-z0-9-]+$/, "must be an alias or a full claude-* model id"),
]);
export type Model = z.infer<typeof Model>;

/** Defaults tuned for the Pro plan. Projects can override any of them in config. */
/** Claude Code's effort level (`--effort`): how much the model thinks per turn. */
export const Effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type Effort = z.infer<typeof Effort>;

/** Per-role effort, chosen with the role evals. A role not listed runs at its model's default. */
export const DEFAULT_EFFORTS: Partial<Record<RoleId, Effort>> = {};

export const DEFAULT_MODELS: Record<RoleId, Model> = {
  architect: "opus",
  designer: "sonnet",
  analyst: "sonnet",
  developer: "sonnet",
  reviewer: "sonnet",
  "reviewer-a": "sonnet",
  "reviewer-b": "sonnet",
  // Writes the journeys. Haiku matched Sonnet on its evals, every broken implementation caught (evals, iteration 7).
  "qa-automation": "haiku",
  "qa-exploratory": "sonnet",
  utility: "haiku",
};
