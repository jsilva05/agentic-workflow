import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { AGENTIC_DIR } from "../formats/index.js";

/** Where renders go by default: inside the project (so any role can open them), never committed. */
export const RENDERS_DIR = join(AGENTIC_DIR, "renders");

export interface RenderOptions {
  /** Viewport widths in CSS pixels, e.g. [375, 1280]. */
  widths: number[];
  /** Colour schemes to render, e.g. ["light", "dark"]. */
  schemes: ("light" | "dark")[];
  /** Folder for the PNGs. Default: <project>/.agentic/renders. */
  out: string;
  /** Viewport height before the full-page capture grows it. */
  height?: number;
}

export interface Rendered {
  path: string;
  width: number;
  /** The page's width when it's wider than the viewport: content that scrolls sideways. */
  overflowsTo?: number;
}

/**
 * Renders HTML files or URLs in headless Chromium (Playwright) and saves full-page PNGs, one per
 * width and colour scheme, so a role can look at what it built instead of only reading the markup.
 * Returns each PNG (named <page>@<width>[-dark].png) and whether the page overflowed the viewport sideways.
 */
export async function render(targets: string[], opts: RenderOptions): Promise<Rendered[]> {
  const { chromium } = await import("playwright").catch(() => {
    throw new Error("Playwright isn't installed with the toolkit. In the toolkit folder: bun install && bunx playwright install chromium");
  });
  const browser = await chromium.launch().catch((e: Error) => {
    throw new Error(`Couldn't start Chromium (${e.message.split("\n")[0]}). Install it once with: bunx playwright install chromium`);
  });
  mkdirSync(opts.out, { recursive: true });
  const written: Rendered[] = [];
  try {
    for (const target of targets) {
      const url = /^https?:\/\//.test(target) ? target : pathToFileURL(resolve(target)).href;
      if (url.startsWith("file:") && !existsSync(resolve(target))) throw new Error(`No such file: ${target}`);
      const name = /^https?:\/\//.test(target) ? new URL(target).host.replace(/[^a-z0-9]+/gi, "-") : basename(target, extname(target));
      for (const scheme of opts.schemes) {
        for (const width of opts.widths) {
          const page = await browser.newPage({ viewport: { width, height: opts.height ?? 900 }, colorScheme: scheme });
          await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 }).catch(() => page.waitForLoadState("load"));
          const path = join(opts.out, `${name}@${width}${scheme === "dark" ? "-dark" : ""}.png`);
          const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
          await page.screenshot({ path, fullPage: true });
          await page.close();
          written.push({ path, width, ...(scrollWidth > width && { overflowsTo: scrollWidth }) });
        }
      }
    }
  } finally {
    await browser.close();
  }
  return written;
}

/** Keeps renders out of git in projects set up before `.agentic/.gitignore` existed. */
export function ignoreRenders(projectRoot: string) {
  const path = join(projectRoot, AGENTIC_DIR, ".gitignore");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (!current.split("\n").includes("renders/")) writeFileSync(path, `${current}${current && !current.endsWith("\n") ? "\n" : ""}renders/\n`);
}
