// Build the standalone Chinese checkpoint entry points from src/zh.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { generate } from "./zh-entities.mjs";

const base = fileURLToPath(new URL("../", import.meta.url));
const file = path => resolve(base, path);
const out = file("dist/zh");
mkdirSync(out, { recursive: true });
const { name, version } = JSON.parse(readFileSync(file("package.json")));
const alias = {
  htmlparser2: file("node_modules/htmlparser2/dist/esm/Parser.js"),
  entitiesDirect: file("node_modules/entities/dist/esm/decode.js"),
};
const compactEntities = {
  name: "compact-entities",
  setup(b) {
    b.onLoad({ filter: /[/\\]generated[/\\]decode-data-html\.js$/ }, async ({ path }) => {
      const { htmlDecodeTree } = await import(path);
      return generate(htmlDecodeTree, b.initialOptions.platform === "browser");
    });
  },
};
for (const platform of ["node", "browser"]) {
  const result = await build({
    entryPoints: [file("src/zh/" + (platform === "node" ? "index.js" : "browser.js"))],
    outfile: file("dist/zh/" + (platform === "node" ? "index.js" : "browser.js")),
    bundle: true,
    platform,
    alias,
    plugins: platform === "browser"
      ? [compactEntities, {
          name: "browser-compact",
          setup(b) {
            b.onResolve({ filter: /^\.\/compact\.js$/ }, () => ({ path: file("src/zh/compact-browser.js") }));
          },
        }]
      : [compactEntities],
    define: { __WEBXTRACT_VERSION__: JSON.stringify(name + "-" + version) },
    format: "esm",
    target: platform === "node" ? "node20" : "es2022",
    minify: true,
    write: false,
    charset: "utf8",
    legalComments: "none",
  });
  const content = result.outputFiles[0].contents;
  writeFileSync(file("dist/zh/" + (platform === "node" ? "index.js" : "browser.js")), content);
  const bytes = gzipSync(content, { level: 9 }).length;
  console.log("dist/zh/" + platform, bytes, "bytes gzipped (without weights)");
}
copyFileSync(file("src/zh/index.d.ts"), file("dist/zh/index.d.ts"));
for (const name of ["tiny.bin", "zh.bin", "zh-author.bin"]) copyFileSync(file("weights/" + name), file("dist/zh/" + name));
await build({
  entryPoints: [file("src/zh/batch.js")],
  outfile: file("dist/zh/batch.js"),
  platform: "node", target: "node20", format: "esm", minify: true,
});

// Default Node entry: keep the upstream rich extractor and route Chinese
// pages through the standalone zh engine. Upstream and zh stay as external
// siblings in dist/.
await build({
  entryPoints: [file("src/main-node.js")],
  outfile: file("dist/index.js"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: true,
  charset: "utf8",
  legalComments: "none",
  plugins: [{
    name: "main-external",
    setup(b) {
      b.onResolve({ filter: /upstream-node\.js$/ }, () => ({ path: "./upstream-node.js", external: true }));
      b.onResolve({ filter: /^\.\/zh\/index\.js$/ }, () => ({ path: "./zh/index.js", external: true }));
    },
  }],
});

// Default browser entry: bundle both engines and embed the Chinese weights
// so a single self-contained module also works in Workers without fetch.
const browserMain = await build({
  entryPoints: [file("src/main-browser.js")],
  outfile: file("dist/browser.js"),
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "esm",
  minify: true,
  write: false,
  charset: "utf8",
  legalComments: "none",
  loader: { ".bin": "binary" },
  define: { __WEBXTRACT_VERSION__: JSON.stringify(name + "-" + version) },
  alias,
  plugins: [compactEntities, {
    name: "browser-compact",
    setup(b) {
      b.onResolve({ filter: /^\.\/compact\.js$/ }, () => ({ path: file("src/zh/compact-browser.js") }));
    },
  }],
});
writeFileSync(file("dist/browser.js"), browserMain.outputFiles[0].contents);
console.log("dist/browser.js", gzipSync(browserMain.outputFiles[0].contents, { level: 9 }).length, "bytes gzipped (with zh weights)");
copyFileSync(file("src/zh/batch.d.ts"), file("dist/zh/batch.d.ts"));
