import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { AGENTIC_DIR } from "../formats/index.js";
import { RENDERS_DIR, ignoreRenders, render } from "./render.js";

export interface RenderFlags {
  project: string;
  widths: string;
  dark?: boolean;
  out?: string;
}

/** `orchestrator render a.html b.html --widths 375,1280 [--dark]`: prints one PNG path per line. */
export async function runRender(targets: string[], flags: RenderFlags) {
  const root = resolve(flags.project);
  const widths = flags.widths.split(",").map((w) => Number(w.trim()));
  if (widths.some((w) => !Number.isInteger(w) || w < 200 || w > 3840)) throw new Error(`--widths takes pixel widths like 375,1280; got "${flags.widths}"`);
  const inProject = existsSync(join(root, AGENTIC_DIR));
  const out = flags.out ? resolve(flags.out) : join(inProject ? root : process.cwd(), RENDERS_DIR);
  if (!flags.out && inProject) ignoreRenders(root);
  const pngs = await render(targets, { widths, schemes: flags.dark ? ["light", "dark"] : ["light"], out });
  for (const r of pngs) {
    const shown = relative(process.cwd(), r.path) || r.path;
    console.log(r.overflowsTo ? `${shown}  ⚠ ${r.overflowsTo}px wide at a ${r.width}px viewport: content scrolls sideways` : shown);
  }
}
