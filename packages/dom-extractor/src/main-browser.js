import * as base from "../dist/upstream-browser.js";
import * as zh from "./zh/browser.js";
import tinyBytes from "../weights/tiny.bin";
import zhBytes from "../weights/zh.bin";
import authorBytes from "../weights/zh-author.bin";
import { createMainExtractor } from "./main-common.js";

zh.initWithBytes(tinyBytes, zhBytes, authorBytes);
const main = createMainExtractor(base, zh);
export const ExtractError = main.ExtractError;
export const modelVersion = main.modelVersion;
export const extract = main.extract;
export const extractMany = main.extractMany;
