import { existsSync, readFileSync } from "node:fs";
import { parseWeights, parseZh, parseBodyModel } from "./compact-core.js";

const loaded = parseWeights(readFileSync(new URL("./tiny.bin", import.meta.url)));
// The optional Chinese body model ships beside the original checkpoint. A
// missing or unreadable file leaves every page on the original model.
const zhFile = new URL("./zh.bin", import.meta.url);
let zh = null;
if (existsSync(zhFile)) {
  try {
    zh = parseZh(readFileSync(zhFile));
  } catch (e) {
    console.warn(`webxtract: ignoring zh.bin (${e.message}); Chinese pages use the original model`);
  }
}

const creditFile = new URL('./zh-author.bin', import.meta.url);
if (zh && existsSync(creditFile)) {
  try {
    zh.credit = parseBodyModel(readFileSync(creditFile), 73);
  } catch (e) {
    console.warn(`webxtract: ignoring zh-author.bin (${e.message})`);
  }
}

export const limits = loaded.limits;
export const runBodyHybrid = loaded.runBodyHybrid;
export const runRanker = loaded.runRanker;
export const runDateHybrid = loaded.runDateHybrid;
export const runAuthorHybrid = loaded.runAuthorHybrid;
export function zhModel() {
  return zh;
}
