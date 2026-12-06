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
 *   GET /api/asks/ASK-1/raw/<path>  a file as is (HTML mockups, in a sandbox); relative links in it resolve to its siblings
 */
export function createDashboardServer(
  store: ProjectStore,
  pagePath = join(TOOLKIT_ROOT, "dashboard", "index.html"),
  onRequest: () => void = () => {},
): Server {
  return createServer((req, res) => {
    onRequest();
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

  // Files are addressed by path (…/raw/web/design/a.html) so a mockup's relative links (b.html, style.css)
  // resolve to its sibling files. ?path= still works for older links.
  const path = parts.length > 4 ? parts.slice(4).map(decodeURIComponent).join("/") : (url.searchParams.get("path") ?? "");
  const file = store.readAskFile(id, path);
  if (parts[3] === "raw") {
    // Mockups may run scripts, but sandboxed: no same-origin access to the API or the page.
    res.setHeader("Content-Security-Policy", "sandbox allow-scripts");
    const type = contentType(path);
    // In the dashboard's viewer, links between mockups are handed to the page, which loads the target
    // the same way it loaded this one: navigating inside a sandboxed frame isn't reliable everywhere.
    const body = url.searchParams.has("embed") && type === "text/html" ? embedLinks(file.toString("utf8")) : file;
    return send(res, 200, type.startsWith("text/") || type.endsWith("json") ? `${type}; charset=utf-8` : type, body);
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

/** Relative links in a mockup post the target's path to the dashboard instead of navigating the frame. */
const LINK_BRIDGE =
  `<script>document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href");if(!h||/^([a-z][a-z0-9+.-]*:|#|\\/\\/)/i.test(h))return;e.preventDefault();parent.postMessage({mockupLink:new URL(h,location.href).pathname},"*");},true);` +
  // Left and right arrows page through the mockups, even after a click inside one (unless the user is typing).
  `document.addEventListener("keydown",function(e){if((e.key!=="ArrowLeft"&&e.key!=="ArrowRight")||e.altKey||e.ctrlKey||e.metaKey)return;var t=e.target;if(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))return;parent.postMessage({mockupKey:e.key},"*");});` +
  // The content's real size, so the dashboard can scale a tall mockup (a phone) to fit the window.
  `(function(){function size(){var b=document.body;if(!b)return;var h=0,w=0;for(var i=0;i<b.children.length;i++){var r=b.children[i].getBoundingClientRect();if(r.bottom>h)h=r.bottom;if(r.right>w)w=r.right;}h+=window.scrollY+(parseFloat(getComputedStyle(b).marginBottom)||0);parent.postMessage({mockupSize:{w:Math.ceil(w),h:Math.ceil(h)}},"*");}` +
  `addEventListener("load",size);if(window.ResizeObserver)new ResizeObserver(size).observe(document.documentElement);size();})();</script>`;

export function embedLinks(html: string): string {
  return /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${LINK_BRIDGE}</body>`) : html + LINK_BRIDGE;
}

function contentType(path: string): string {
  const types: Record<string, string> = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", json: "application/json" };
  return types[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "text/plain";
}

function json(res: ServerResponse, body: unknown) {
  send(res, 200, "application/json; charset=utf-8", JSON.stringify(body));
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}
