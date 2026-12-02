import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { AskId } from "../formats/index.js";
import { renderMarkdown, splitHeader } from "../markdown.js";
import type { ProjectStore } from "../store.js";
import { TOOLKIT_ROOT } from "../toolkit.js";
import { askView, projectView } from "./dashboard.js";

/**
 * The dashboard's server: one page plus a read-only JSON API over a project's asks.
 * It only listens on 127.0.0.1 and never writes.
 *
 *   GET /                          the page
 *   GET /api/project               project name and ask summaries
 *   GET /api/asks/ASK-1            one ask's view
 *   GET /api/asks/ASK-1/file?path= a deliverable: Markdown rendered, other text as is
 *   GET /api/asks/ASK-1/raw?path=  a file as is (HTML mockups, in a sandbox)
 */
export function createDashboardServer(store: ProjectStore, pagePath = join(TOOLKIT_ROOT, "dashboard", "index.html")): Server {
  return createServer((req, res) => {
    try {
      route(store, pagePath, req, res);
    } catch (e) {
      send(res, 404, "application/json", JSON.stringify({ error: (e as Error).message }));
    }
  });
}

function route(store: ProjectStore, pagePath: string, req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "GET") return send(res, 405, "text/plain", "read-only");
  const url = new URL(req.url ?? "/", "http://localhost");
  const parts = url.pathname.split("/").filter(Boolean);

  if (parts.length === 0) return send(res, 200, "text/html; charset=utf-8", readFileSync(pagePath));
  if (parts[0] !== "api") return send(res, 404, "text/plain", "not found");
  if (parts[1] === "project" && parts.length === 2) return json(res, projectView(store));
  if (parts[1] !== "asks" || !parts[2]) return send(res, 404, "text/plain", "not found");

  const id = AskId.parse(parts[2]);
  if (parts.length === 3) return json(res, askView(store, id));

  const path = url.searchParams.get("path") ?? "";
  const file = store.readAskFile(id, path);
  if (parts[3] === "raw") {
    // Mockups may run scripts, but sandboxed: no same-origin access to the API or the page.
    res.setHeader("Content-Security-Policy", "sandbox allow-scripts");
    return send(res, 200, `${contentType(path)}; charset=utf-8`, file);
  }
  if (parts[3] === "file") {
    const text = file.toString("utf8");
    if (!path.endsWith(".md")) return json(res, { path, kind: path.endsWith(".html") ? "html" : "text", text });
    const { header, body } = splitHeader(text);
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    return json(res, { path, kind: "markdown", header, html: renderMarkdown(body, folder) });
  }
  return send(res, 404, "text/plain", "not found");
}

function contentType(path: string): string {
  if (path.endsWith(".html")) return "text/html";
  if (path.endsWith(".svg")) return "image/svg+xml";
  return "text/plain";
}

function json(res: ServerResponse, body: unknown) {
  send(res, 200, "application/json; charset=utf-8", JSON.stringify(body));
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}
