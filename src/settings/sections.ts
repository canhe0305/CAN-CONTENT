import { Plugins } from "../plugins/Plugins";
import { Differ } from "./Differ";
import { Language } from "./Language";
import type { Section } from "./section";
import { Upkeep } from "./Upkeep";

/** 設置裡有哪些段落，由上往下。多一段就是多一個檔案，再加進這一行 */
export const SECTIONS: Section[] = [Language, Differ, Plugins, Upkeep];
