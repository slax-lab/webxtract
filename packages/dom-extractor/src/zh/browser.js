import { extractWithBundle } from "./engine.js";
import { getLimits, initWeights, initZh } from "./compact-browser.js";

export const modelVersion = __WEBXTRACT_VERSION__;

let readyPromise = null;

async function load(url) {
  const res = await fetch(url);
  if (!res.ok) throw Error(`Failed to load weights (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

// zhUrl optionally loads the Chinese body model. Without it, or when it fails
// to load, every page uses the original model.
export function init(weightsUrl = new URL("./tiny.bin", import.meta.url).href, zhUrl = new URL("./zh.bin", import.meta.url).href, authorUrl = new URL("./zh-author.bin", import.meta.url).href) {
  if (!readyPromise) {
    const zh = zhUrl
      ? load(zhUrl).catch((e) => {
          console.warn(`webxtract: zh.bin unavailable (${e.message}); Chinese pages use the original model`);
          return null;
        })
      : null;
    const credits = zhUrl && authorUrl ? load(authorUrl).catch(e => {
      console.warn(`webxtract: zh-author.bin unavailable (${e.message})`);
      return null;
    }) : null;
    readyPromise = Promise.all([load(weightsUrl), zh, credits]).then(([tiny, zhBytes, authorBytes]) => {
      initZh(zhBytes, authorBytes);
      return initWeights(tiny);
    });
  }
  return readyPromise;
}

export function initWithBytes(weightsBytes, zhBytes = null, authorBytes = null) {
  initZh(zhBytes, authorBytes);
  return initWeights(weightsBytes);
}

export async function extractDetailed(html, options = {}) {
  if (typeof html !== "string" || !html.trim()) {
    throw Error("HTML input is empty");
  }
  if (!/<[a-zA-Z][^>]*>/u.test(html)) {
    throw Error("HTML has no usable DOM elements");
  }
  const model = {
    manifest: {
      gbdt_groups: ["date"],
      author_uses_stage1: true,
      thresholds: getLimits(),
    },
  };
  return {
    modelVersion,
    ...extractWithBundle(html, model, {
      url: options?.url ?? null,
      trace: Boolean(options?.trace),
      allowNonArticle: options?.allowNonArticle,
      rich: true,
    }),
  };
}

export async function extract(html, options = {}) {
  await init(options.weightsUrl, options.zhUrl, options.authorUrl);
  if (typeof html !== "string" || !html.trim()) {
    throw Error("HTML input is empty");
  }
  if (!/<[a-zA-Z][^>]*>/u.test(html)) {
    throw Error("HTML has no usable DOM elements");
  }
  const model = {
    manifest: {
      gbdt_groups: ["date"],
      author_uses_stage1: true,
      thresholds: getLimits(),
    },
  };
  return {
    modelVersion,
    ...extractWithBundle(html, model, {
      url: options?.url ?? null,
      trace: Boolean(options?.trace),
      allowNonArticle: options?.allowNonArticle,
    }),
  };
}
