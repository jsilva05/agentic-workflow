import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { ignoreRenders, render } from "../src/commands/render.js";

const mockup = join(import.meta.dir, "..", "examples", "sample-project", "asks", "ASK-1", "web", "design", "share-dialog.html");
const pngWidth = (path: string) => readFileSync(path).readUInt32BE(16); // IHDR width

describe("orchestrator render", () => {
  it("screenshots a page at each width and colour scheme", async () => {
    const out = mkdtempSync(join(tmpdir(), "agentic-render-"));
    const pngs = await render([mockup], { widths: [375, 1280], schemes: ["light", "dark"], out });
    expect(pngs.map((p) => p.slice(out.length + 1))).toEqual(["share-dialog@375.png", "share-dialog@1280.png", "share-dialog@375-dark.png", "share-dialog@1280-dark.png"]);
    for (const p of pngs) expect(readFileSync(p).subarray(1, 4).toString()).toBe("PNG");
    // Pixel widths follow the viewport (times the device scale factor).
    expect(pngWidth(pngs[1]!) / pngWidth(pngs[0]!)).toBeCloseTo(1280 / 375, 1);
  }, 60_000);

  it("says so when a file doesn't exist", async () => {
    await expect(render(["nope.html"], { widths: [375], schemes: ["light"], out: mkdtempSync(join(tmpdir(), "agentic-render-")) })).rejects.toThrow(/No such file: nope.html/);
  }, 60_000);

  it("keeps renders out of git, once", () => {
    const root = mkdtempSync(join(tmpdir(), "agentic-render-root-"));
    require("node:fs").mkdirSync(join(root, ".agentic"));
    ignoreRenders(root);
    ignoreRenders(root);
    expect(readFileSync(join(root, ".agentic", ".gitignore"), "utf8")).toBe("renders/\n");
    expect(existsSync(join(root, ".agentic", ".gitignore"))).toBe(true);
  });
});
