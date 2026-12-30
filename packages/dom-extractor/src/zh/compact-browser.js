import { parseWeights, parseZh, parseBodyModel } from "./compact-core.js";

let loaded = null;
let zh = null;

export function initWeights(bytes) {
  loaded = parseWeights(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return loaded.limits;
}

export function initZh(bytes, creditBytes = null) {
  zh = null;
  if (!bytes) return;
  try {
    zh = parseZh(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  } catch (e) {
    console.warn(`webxtract: ignoring zh.bin (${e.message}); Chinese pages use the original model`);
  }
  if (zh && creditBytes) {
    try {
      zh.credit = parseBodyModel(new Uint8Array(creditBytes), 73);
    } catch (e) {
      console.warn(`webxtract: ignoring zh-author.bin (${e.message})`);
    }
  }
}

export function zhModel() {
  return zh;
}

export function getLimits() {
  if (!loaded) throw Error("Webxtract weights not loaded; call init() first");
  return loaded.limits;
}

export const limits = {};
export function runBodyHybrid(...args) {
  return loaded.runBodyHybrid(...args);
}
export function runRanker(...args) {
  return loaded.runRanker(...args);
}
export function runDateHybrid(...args) {
  return loaded.runDateHybrid(...args);
}
export function runAuthorHybrid(...args) {
  return loaded.runAuthorHybrid(...args);
}
