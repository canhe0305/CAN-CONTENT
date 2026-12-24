import { Plugins } from "../plugins/Plugins";
import { say } from "../shared/language";
import { Appearance } from "./Appearance";
import { Daily } from "./Daily";
import { Differ } from "./Differ";
import { Language } from "./Language";
import { Width } from "./Width";
import type { Page } from "./section";
import { Upkeep } from "./Upkeep";
import { Writing } from "./Writing";

/** 設置的左邊有哪幾頁、每一頁由上往下有哪些段落。多一段就是多一個檔案，再加進這裡 */
export const PAGES: Page[] = [
  { id: "general", name: () => say.general, parts: [Language, Appearance, Width, Writing, Daily, Differ] },
  { id: "plugins", name: () => say.plugins, parts: [Plugins] },
  { id: "document", name: () => say.documentSettings, parts: [Upkeep], needsDocument: true },
];
