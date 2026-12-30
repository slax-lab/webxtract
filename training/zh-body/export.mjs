// Export Chinese body-model inputs with the same code that runs at inference.
// Usage: node training/zh-body/export.mjs
// Reads data/zh-body/pages.jsonl and html/, writes blocks.jsonl and rows.f32
// (ZH_ROW float32 values per block, in page and block order).
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const pkg = path.join(repo, "packages/dom-extractor");
const data = path.join(repo, "data/zh-body");
const nm = path.join(pkg, "node_modules");
const work = path.join(data, "build");
fs.mkdirSync(work, { recursive: true });

const { build } = await import(pathToFileURL(path.join(nm, "esbuild/lib/main.js")));
const nested = path.join(nm, "htmlparser2/node_modules/entities");
const entities = fs.existsSync(nested) ? nested : path.join(nm, "entities");
await build({
  stdin: {
    resolveDir: path.join(pkg, "src/zh"),
    contents: `
      export { prepareBody, extractWithBundle } from "./engine.js";
      export { zhRows, isChinesePage, ZH_ROW } from "./zh.js";
      export { limits } from "./compact.js";
    `,
  },
  outfile: path.join(work, "trace.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  define: { __WEBXTRACT_VERSION__: '"export"' },
  alias: {
    htmlparser2: path.join(nm, "htmlparser2/dist/esm/Parser.js"),
    entitiesDirect: path.join(entities, "dist/esm/decode.js"),
  },
  logLevel: "warning",
});
// Always export against the original checkpoint and without a Chinese model.
fs.copyFileSync(path.join(pkg, "weights/tiny.bin"), path.join(work, "tiny.bin"));
fs.rmSync(path.join(work, "zh.bin"), { force: true });
const m = await import(pathToFileURL(path.join(work, "trace.mjs")));

const bundle = { manifest: { gbdt_groups: ["date"], author_uses_stage1: true, thresholds: m.limits } };
const pages = fs.readFileSync(path.join(data, "pages.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse);
const rowsFd = fs.openSync(path.join(data, "rows.f32"), "w");
const out = fs.createWriteStream(path.join(data, "blocks.jsonl"));
let offset = 0, failed = 0, chinese = 0;
const round = (v) => Math.round(v * 1e4) / 1e4;

for (const p of pages) {
  const file = path.join(data, "html", p.id + ".html.gz");
  try {
    const html = gunzipSync(fs.readFileSync(file)).toString("utf8");
    const { blocks, meta, pctx, body } = m.prepareBody(html, bundle, p.url);
    if (!blocks.length) throw Error("no blocks");
    const baseline = m.extractWithBundle(html, bundle, { url: p.url });
    const rows = m.zhRows(blocks, body, meta, pctx);
    fs.writeSync(rowsFd, Buffer.from(rows.buffer, rows.byteOffset, rows.byteLength));
    const zh = m.isChinesePage(blocks, body.base);
    chinese += +zh;
    out.write(JSON.stringify({
      id: p.id,
      group: p.group,
      source: p.source,
      zh,
      offset,
      n: blocks.length,
      baseline: baseline.bodyBlockIds,
      baselineArticle: baseline.isArticle,
      blocks: blocks.map((b, i) => ({
        tag: b.tag,
        text: b.text,
        hidden: b.isHidden,
        link: b.wordCount ? round(b.linkWordCount / b.wordCount) : 0,
        base: round(body.base[i]),
        edge: round(body.edge[i]),
      })),
    }) + "\n");
    offset += blocks.length;
  } catch (e) {
    failed++;
  }
}
fs.closeSync(rowsFd);
out.end();
console.log(`exported ${pages.length - failed} pages, ${offset} blocks, ${failed} failed, ${chinese} routed to zh, row width ${m.ZH_ROW}`);
