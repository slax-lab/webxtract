// Build the extractor sources into one module for the training scripts.
// The scripts always run against the original checkpoint. A Chinese model is
// passed explicitly as bundle.zh so each run states which model it uses.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, "../..");
export const data = path.join(repo, "data/zh-body");
const pkg = path.join(repo, "packages/dom-extractor");

export async function loadRuntime(work = path.join(data, "build")) {
  const nm = path.join(pkg, "node_modules");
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
        export { parseZh, parseBodyModel } from "./compact-core.js";
        export { chooseBlocks, bodyTextOf } from "./selection.js";
        export { selectReferences } from "./references.js";
        export { limits } from "./compact.js";
      `,
    },
    outfile: path.join(work, "runtime.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    define: { __WEBXTRACT_VERSION__: '"training"' },
    alias: {
      htmlparser2: path.join(nm, "htmlparser2/dist/esm/Parser.js"),
      entitiesDirect: path.join(entities, "dist/esm/decode.js"),
    },
    logLevel: "warning",
  });
  fs.copyFileSync(path.join(pkg, "weights/tiny.bin"), path.join(work, "tiny.bin"));
  fs.rmSync(path.join(work, "zh.bin"), { force: true });
  const m = await import(pathToFileURL(path.join(work, "runtime.mjs")) + "?" + Date.now());
  const manifest = { gbdt_groups: ["date"], author_uses_stage1: true, thresholds: m.limits };
  return { ...m, bundle: (zh) => ({ manifest, zh }) };
}

export async function* streamJsonl(input) {
  let rest = '';
  for await (const chunk of input) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) if (line.trim()) yield JSON.parse(line);
  }
  if (rest.trim()) yield JSON.parse(rest);
}

export function readJsonl(file) {
  return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}
