import * as base from "../dist/upstream-node.js";
import * as zh from "./zh/index.js";
import { createMainExtractor } from "./main-common.js";

const main = createMainExtractor(base, zh);
export const ExtractError = main.ExtractError;
export const modelVersion = main.modelVersion;
export const extract = main.extract;
export const extractMany = main.extractMany;
