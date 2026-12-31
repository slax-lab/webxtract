// Render selected Chinese body blocks into clean HTML/Markdown for the main
// extraction entry. Only text, links, images and basic formatting are kept.
import { bodyTextOf } from "./selection.js";

const INLINE = new Set([
  "strong", "b", "em", "i", "u", "s", "del", "strike", "code", "kbd", "samp",
  "sub", "sup", "mark", "small", "abbr", "q", "cite", "span",
]);
const SKIP = new Set([
  "script", "style", "noscript", "template", "svg", "canvas", "iframe",
  "object", "embed", "form", "button", "input", "select", "textarea",
]);

const escapeHtml = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const escapeAttr = escapeHtml;
const escapeMd = (s) => String(s ?? "").replace(/([\\`*_[\]])/g, "\\$1");

function urlOf(raw, base, allowMail = false) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const value = raw.trim();
  if (value.startsWith("#")) return value;
  try {
    const u = new URL(value, base || "https://relative.invalid/");
    if (!/^https?:$/.test(u.protocol) && !(allowMail && u.protocol === "mailto:"))
      return "";
    if (!base && !/^(?:https?:)?\/\//i.test(value)) return "";
    return u.href.replace(/[\s()<>\\"]/g, (c) => "%" + c.charCodeAt(0).toString(16));
  } catch {
    return "";
  }
}

function codeLanguage(el) {
  const candidates = [el, ...(el?.findAll ? el.findAll("code") : [])];
  for (const node of candidates) {
    const cls = node?.attrs?.class || "";
    const match = cls.match(/(?:^|\s)(?:language|lang)-([\w+#.-]+)/);
    if (match) return match[1];
    const brush = cls.match(/brush\s*[:=]\s*([\w+#.-]+)/);
    if (brush) return brush[1];
    const data = node?.attrs?.["data-lang"] || node?.attrs?.["data-language"];
    if (data) return data;
  }
  return "";
}

function visible(node) {
  return !node?.context?.isHidden && !node?.context?.isSrOnly;
}

function inlineHtml(item, ctx) {
  if (typeof item === "string") return escapeHtml(item);
  if (!item || typeof item.tag !== "string") return "";
  const tag = item.tag.toLowerCase();
  if (SKIP.has(tag) || !visible(item)) return "";
  if (tag === "br") return "<br>";
  if (tag === "img") {
    const src = urlOf(item.attrs?.src, ctx.base);
    if (!src) return "";
    if (!ctx.imageSeen.has(src)) {
      ctx.imageSeen.add(src);
      ctx.images.push({ src, alt: item.attrs?.alt || "" });
    }
    return `<img src="${escapeAttr(src)}" alt="${escapeAttr(item.attrs?.alt || "")}">`;
  }
  const children = item.children || [];
  const inner = children.map((child) => inlineHtml(child, ctx)).join("");
  if (tag === "a") {
    const href = urlOf(item.attrs?.href, ctx.base, true);
    if (!href) return inner;
    const title = item.attrs?.title ? ` title="${escapeAttr(item.attrs.title)}"` : "";
    return `<a href="${escapeAttr(href)}"${title}>${inner}</a>`;
  }
  if (INLINE.has(tag) || tag === "a") {
    const mapped = tag === "b" ? "strong" : tag === "i" ? "em" : tag === "strike" ? "del" : tag;
    if (mapped === "span") return inner;
    return `<${mapped}>${inner}</${mapped}>`;
  }
  return inner;
}

function inlineMd(item, ctx) {
  if (typeof item === "string") return escapeMd(item);
  if (!item || typeof item.tag !== "string") return "";
  const tag = item.tag.toLowerCase();
  if (SKIP.has(tag) || !visible(item)) return "";
  if (tag === "br") return "\n";
  if (tag === "img") {
    const src = urlOf(item.attrs?.src, ctx.base);
    return src ? `![${escapeMd(item.attrs?.alt || "")}](${src})` : "";
  }
  const inner = (item.children || []).map((child) => inlineMd(child, ctx)).join("");
  if (tag === "a") {
    const href = urlOf(item.attrs?.href, ctx.base, true);
    return href ? `[${inner || escapeMd(href)}](${href})` : inner;
  }
  if (tag === "code" || tag === "kbd" || tag === "samp") {
    const text = (item.children || []).map((child) => typeof child === "string" ? child : child.text?.() || "").join("");
    return "`" + text.replaceAll("`", "\\`") + "`";
  }
  if (tag === "strong" || tag === "b") return `**${inner}**`;
  if (tag === "em" || tag === "i") return `*${inner}*`;
  if (tag === "del" || tag === "s" || tag === "strike") return `~~${inner}~~`;
  if (tag === "sub" || tag === "sup") return inner;
  return inner;
}

function blockItems(block) {
  const items = block.nodes?.length ? block.nodes : block.element?.children || [];
  if (items.length === 1 && items[0] === block.element && block.element?.children)
    return block.element.children;
  return items;
}

function tableRows(block, ctx, markdown) {
  const rows = [];
  for (const row of block.element?.findAll?.("tr") || []) {
    if (row.ancestors().find((a) => a.tag === "table") !== block.element) continue;
    const cells = row.children.filter((c) => c.tag === "th" || c.tag === "td");
    if (!cells.length) continue;
    rows.push({
      head: cells.every((c) => c.tag === "th") || row.parent?.tag === "thead",
      cells: cells.map((cell) => {
        const items = cell.children || [];
        return markdown
          ? items.map((child) => inlineMd(child, ctx)).join("").replace(/\|/g, "\\|").trim()
          : items.map((child) => inlineHtml(child, ctx)).join("").trim();
      }),
    });
  }
  if (!rows.length) return null;
  if (markdown) {
    const lines = rows.map((r) => "| " + r.cells.join(" | ") + " |");
    if (lines.length > 1) lines.splice(1, 0, "| " + rows[0].cells.map(() => "---").join(" | ") + " |");
    return lines.join("\n");
  }
  return (
    "<table>" +
    rows.map((r) => "<tr>" + r.cells.map((cell) => `<${r.head ? "th" : "td"}>${cell}</${r.head ? "th" : "td"}>`).join("") + "</tr>").join("") +
    "</table>"
  );
}

function renderOne(block, ctx, mode) {
  const tag = block.tag || "p";
  const items = blockItems(block);
  const inline = () => items.map((item) => (mode === "md" ? inlineMd(item, ctx) : inlineHtml(item, ctx))).join("");
  if (/^h[1-6]$/.test(tag)) {
    const level = tag[1];
    const text = inline().trim();
    return mode === "md" ? "#".repeat(+level) + " " + text : `<h${level}>${text}</h${level}>`;
  }
  if (tag === "pre") {
    const code = bodyTextOf(block);
    const lang = codeLanguage(block.element);
    if (mode !== "md") ctx.codeBlocks.push({ language: lang, code });
    if (mode === "md") return "```" + lang + "\n" + code + "\n```";
    return `<pre><code${lang ? ` class="language-${escapeAttr(lang)}"` : ""}>${escapeHtml(code)}</code></pre>`;
  }
  if (tag === "table") {
    const table = tableRows(block, ctx, mode === "md");
    if (table) return table;
    const text = bodyTextOf(block);
    return mode === "md" ? text : `<p>${escapeHtml(text)}</p>`;
  }
  if (tag === "blockquote") {
    const text = inline().trim() || escapeMd(block.text || "");
    if (mode === "md") return "> " + text.replace(/\n/g, "\n> ");
    return `<blockquote><p>${escapeHtml(block.text || "")}</p></blockquote>`;
  }
  if (tag === "li") {
    const text = inline().trim();
    if (mode === "md") return text;
    return `<li>${text}</li>`;
  }
  if (tag === "dt" || tag === "dd" || tag === "figcaption") {
    const text = inline().trim() || escapeHtml(block.text || "");
    return mode === "md" ? text : `<p>${text}</p>`;
  }
  if (tag === "#inline") {
    const text = inline().trim();
    return mode === "md" ? text : `<p>${text}</p>`;
  }
  const text = inline().trim();
  if (mode === "md") return text;
  return `<p>${text}</p>`;
}

export function renderRich(view, indices, bodyText, base) {
  const ctx = { base: base || null, images: [], imageSeen: new Set(), codeBlocks: [] };
  const html = [];
  const md = [];
  let list = null;
  const flushList = () => {
    if (!list) return;
    html.push(`</${list.tag}>`);
    md.push(list.md.join("\n"));
    list = null;
  };
  for (const i of indices) {
    const block = view[i];
    if (!block) continue;
    if (block.tag === "li") {
      const tag = block.element?.parent?.tag === "ol" ? "ol" : "ul";
      if (!list || list.tag !== tag) {
        flushList();
        html.push(`<${tag}>`);
        list = { tag, md: [] };
      }
      html.push(renderOne(block, ctx, "html"));
      md.push("- " + (renderOne(block, ctx, "md") || ""));
      continue;
    }
    flushList();
    const h = renderOne(block, ctx, "html");
    const m = renderOne(block, ctx, "md");
    if (h) html.push(h);
    if (m) md.push(m);
  }
  flushList();
  if (!html.length && bodyText) {
    const paragraphs = bodyText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    for (const p of paragraphs) {
      html.push(`<p>${escapeHtml(p)}</p>`);
      md.push(escapeMd(p));
    }
  }
  const text = bodyText || "";
  const wordCount = (text.match(/[\p{Script=Han}]|[A-Za-z0-9]+/gu) || []).length;
  return {
    html: html.join("").trim(),
    markdown: md.join("\n\n").replace(/\n{3,}/g, "\n\n").trim(),
    images: ctx.images,
    codeBlocks: ctx.codeBlocks,
    wordCount,
  };
}
