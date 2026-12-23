import { Plugins } from "../plugins/Plugins";
import { say } from "../shared/language";
import { Differ } from "./Differ";
import { Language } from "./Language";
import type { Page } from "./section";
import { Upkeep } from "./Upkeep";

/** 設置的左邊有哪幾頁、每一頁由上往下有哪些段落。多一段就是多一個檔案，再加進這裡 */
export const PAGES: Page[] = [
  { id: "general", name: () => say.general, parts: [Language, Differ] },
  { id: "plugins", name: () => say.plugins, parts: [Plugins] },
  { id: "document", name: () => say.documentSettings, parts: [Upkeep], needsDocument: true },
];
