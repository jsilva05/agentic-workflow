/**
 * A small Markdown renderer for deliverables, so the dashboard needs no dependency.
 * It covers what the templates use: headings, paragraphs, lists (nested, with
 * checkboxes), tables, code, quotes, rules, emphasis and links. Everything is
 * escaped first, so a deliverable can never inject HTML into the page.
 */

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Split a deliverable into its YAML header (raw text) and Markdown body. */
export function splitHeader(text: string): { header?: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  return m ? { header: m[1]!, body: m[2]! } : { body: text };
}

/**
 * Links to other files of the ask (relative paths) get a data-file attribute
 * resolved against `base`, so the page can open them in place. Others open in a new tab.
 */
function inline(text: string, base: string): string {
  const codes: string[] = [];
  let s = escape(text).replace(/`([^`]+)`/g, (_, c: string) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, href: string) => {
      if (/^https?:\/\//.test(href)) return `<a href="${href}" target="_blank" rel="noreferrer">${label}</a>`;
      return `<a href="#" data-file="${resolvePath(base, href)}">${label}</a>`;
    });
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => `<code>${codes[Number(i)]}</code>`);
}

function resolvePath(base: string, href: string): string {
  const parts = base ? base.split("/") : [];
  for (const p of href.split("/")) {
    if (p === "..") parts.pop();
    else if (p !== "." && p !== "") parts.push(p);
  }
  return parts.join("/");
}

interface Item {
  indent: number;
  ordered: boolean;
  text: string;
}

function renderList(items: Item[], base: string): string {
  let html = "";
  let i = 0;
  const walk = (indent: number): string => {
    const ordered = items[i]!.ordered;
    let out = ordered ? "<ol>" : "<ul>";
    while (i < items.length && items[i]!.indent >= indent) {
      const item = items[i]!;
      if (item.indent > indent) {
        out = out.replace(/<\/li>$/, "") + walk(item.indent) + "</li>";
        continue;
      }
      i++;
      const task = /^\[( |x|X)\]\s+(.*)$/.exec(item.text);
      const body = task ? `<input type="checkbox" disabled${task[1] !== " " ? " checked" : ""}> ${inline(task[2]!, base)}` : inline(item.text, base);
      out += `<li${task ? ' class="task"' : ""}>${body}</li>`;
    }
    return out + (ordered ? "</ol>" : "</ul>");
  };
  while (i < items.length) html += walk(items[i]!.indent);
  return html;
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

/** Render a Markdown body. `base` is the folder of the file, for relative links. */
export function renderMarkdown(md: string, base = ""): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "), base)}</p>`);
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^```(\w*)/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^```/.test(lines[i]!)) code.push(lines[i]!);
      out.push(`<pre><code>${escape(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (/^\s*$/.test(line)) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push(`<h${heading[1]!.length}>${inline(heading[2]!, base)}</h${heading[1]!.length}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      flush();
      out.push("<hr>");
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]!)) {
      flush();
      const head = cells(line);
      i++;
      const rows: string[][] = [];
      while (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1]!)) rows.push(cells(lines[++i]!));
      out.push(
        `<table><thead><tr>${head.map((h) => `<th>${inline(h, base)}</th>`).join("")}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, base)}</td>`).join("")}</tr>`).join("") +
          `</tbody></table>`,
      );
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const quote: string[] = [line.replace(/^>\s?/, "")];
      while (i + 1 < lines.length && /^>\s?/.test(lines[i + 1]!)) quote.push(lines[++i]!.replace(/^>\s?/, ""));
      out.push(`<blockquote>${renderMarkdown(quote.join("\n"), base)}</blockquote>`);
      continue;
    }
    const listItem = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    if (listItem.test(line)) {
      flush();
      const items: Item[] = [];
      while (i < lines.length) {
        const m = listItem.exec(lines[i]!);
        if (m) items.push({ indent: m[1]!.length, ordered: /\d/.test(m[2]!), text: m[3]! });
        else if (/^\s{2,}\S/.test(lines[i]!) && items.length) items.at(-1)!.text += " " + lines[i]!.trim();
        else break;
        i++;
      }
      i--;
      out.push(renderList(items, base));
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out.join("\n");
}
