import type { Dock } from "./dock";
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { Place } from "./extra";
import type { Look, Style } from "./ink";
import { say, type Language } from "./language";

export type DocKind = "main" | "slides";
export type Content = { text: string | null; sha: string | null };
export type Snapshot = {
  root: string;
  name: string;
  main: Content;
  slides: Content;
  slides_error: string | null;
  is_note?: boolean;
  main_path?: string;
};
export type SaveResult =
  | { status: "saved"; sha: string }
  | { status: "conflict"; text: string; sha: string };
export type External =
  | ({ kind: "main" } & Content)
  | ({ kind: "slides" } & Content)
  | { kind: "main_unreadable"; error: string }
  | { kind: "slides_invalid"; error: string }
  | { kind: "assets"; names: string[] };
export type Block = {
  heading_path: string[];
  block_type: "heading" | "paragraph" | "list" | "code" | "table" | "quote" | "image" | "html" | "footnote" | "rule";
  ordinal: number;
  hash: string;
  source: string;
  start_line: number;
  end_line: number;
  heading?: { level: number; text: string; slug: string };
};
export type Link = {
  id: string;
  status: "unbound" | "matched" | "modified" | "split" | "missing";
  block: number | null;
  slug: string;
};
export type Analysis = { blocks: Block[]; stats: { words: number; minutes: number }; links: Link[] };
export type HistoryItem = {
  id: string;
  timestamp: string;
  label: string;
  trigger: string;
  main_changed: boolean;
  slides_changed: boolean;
  restorable: boolean;
};
/** 對照中的一段；level 是標題層級 */
export type Passage = { text: string; start: number; end: number; level: number | null };
/** link 是左邊對應段落的序號 */
export type Counterpart = Passage & { link: number | null; same: boolean; moved: boolean };
export type Comparison = { left: Passage[]; right: Counterpart[]; related: boolean };
export type VersionCompare = {
  main_then: string;
  slides_now: string | null;
  slides_then: string | null;
  main_changed: boolean;
  slides_changed: boolean;
};

export type Png = { base64: string; width: number; height: number };

/** 檔案裡有多少不是內容；sample 是開頭的原始碼，true 為文字 */
export type Noise = { total: number; kept: number; images: number; fonts: string[]; sizes: number; colors: string[]; styles: number; sample: [string, boolean][] };

export type Target = "main" | "slides" | "skip";
export type PdfItem =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "item"; text: string }
  | { kind: "image"; base64: string };
export type PdfResult = { items: PdfItem[]; warnings: string[]; noise?: Noise };
export type Incoming = { path: string; error?: string } & Partial<PdfResult>;
export type Parsed = { name: string; kind: "docx" | "pptx" | "pdf" | "md"; slides: number; text: string; warnings: string[]; error: string | null; noise: Noise };
export type ImportPlan = {
  slides: number;
  same_slides: number;
  linked: number;
  images: number;
};
export type AssetInfo = { path: string; bytes: number; usage: "active" | "history" | "orphan" };

/** 放文件的資料夾；第一個是預設的 */
export type Library = { path: string; name: string; missing: boolean; current: boolean };

export type Entry = { name: string; path: string; document: boolean };
/** 選資料夾時看到的一層 */
export type Listing = { path: string; trail: Entry[]; folders: Entry[]; files: Entry[] };

/** 哪個視窗把 Daily 寫成什麼樣子 */
export type Wrote = { root: string; text: string; sha: string; from: string; /** 剛清掉的內容 */ was?: string | null };

/** version 是文件底下看得見的一版，original 是匯入時的原版 */
export type TreeKind = "folder" | "note" | "bundle" | "version" | "original";
/** time 是版本寫下的時候，毫秒 */
export type TreeNode = { name: string; path: string; kind: TreeKind; children: TreeNode[]; time?: number | null };

/** 首頁上的一份文件；cover 是第一頁投影片的標題 */
export type Paper = { path: string; name: string; text: string; cover: string; modified: number };

/** 能解析成正文或投影片的檔案 */
export const DOCUMENTS = [{ get name() { return say.documents; }, extensions: ["docx", "pptx", "pdf", "md", "markdown", "txt"] }];
export const isDocument = (path: string) => DOCUMENTS[0].extensions.includes(path.split(".").pop()!.toLowerCase());

/** 圓的視窗要裝下什麼 */
export type Shape = "idle" | "wide" | "down" | "up";
export type Maker = "gemini" | "openai" | "deepseek" | "ollama" | "custom";
/** 連到哪裡、用哪個模型 */
export type ModelLink = { maker: Maker; url: string; model: string };

/** 整個檔案平常是 ArrayBuffer；Tauri 換過另一條路之後是一串數字，見 `src-tauri/src/bytes.rs` */
type Sent = ArrayBuffer | number[];
const whole = (b: Sent) => (Array.isArray(b) ? new Uint8Array(b).buffer : b);

/** 視窗裡的一格 */
export type Seat = { x: number; y: number; w: number; h: number };
export type WebPage = { url: string; title: string; loading: boolean; back: boolean; forward: boolean };

export const api = {
  libraries: () => invoke<Library[]>("libraries"),
  isLibrary: (path: string) => invoke<boolean>("is_library", { path }),
  browse: (path: string) => invoke<Listing>("browse", { path }),
  places: () => invoke<[string, string][]>("places"),
  newLibrary: (parent: string, name: string) => invoke<void>("new_library", { parent, name }),
  enterLibrary: (path: string, create = false) => invoke<void>("enter_library", { path, create }),
  leaveLibrary: (path: string) => invoke<void>("leave_library", { path }),
  papers: () => invoke<Paper[]>("papers"),
  tree: () => invoke<TreeNode[]>("tree"),
  listDir: (path: string) => invoke<TreeNode[]>("list_dir", { path }),
  readNote: (path: string) => invoke<string>("read_note", { path }),
  createNote: (name: string, dir?: string) => invoke<string>("create_note", { name, dir: dir ?? null }),
  createFolder: (name: string, parent?: string) => invoke<string>("create_folder", { name, parent: parent ?? null }),
  renameEntry: (path: string, name: string) => invoke<string>("rename_entry", { path, name }),
  trashEntry: (path: string) => invoke<void>("trash_entry", { path }),
  duplicate: (path: string) => invoke<string>("duplicate", { path }),
  remember: (path: string) => invoke<void>("remember", { path }),
  forget: (path: string) => invoke<void>("forget", { path }),
  create: (name: string) => invoke<string>("create_project", { name }),
  dropEmpty: (path: string) => invoke<void>("drop_empty", { path }),
  /** 整個 Daily 是一份文件 */
  daily: () => invoke<{ root: string; text: string; sha: string | null }>("daily"),
  /** 可以放在哪些資料夾，現在是哪一個 */
  dailyPlaces: () => invoke<{ current: string; all: string[] }>("daily_places"),
  dailyMove: (to: string) => invoke<Wrote>("daily_move", { to }),
  /** 把 Daily 裡的圖片抄一份到開著的文件，回傳新的路徑 */
  dailyUse: (path: string) => invoke<string>("daily_use", { path }),
  dailyOpen: (day: string) => invoke<string>("daily_open", { day }),
  dailyAdd: (day: string, text: string) => invoke<Wrote>("daily_add", { day, text }),
  dailySave: (text: string, base: string | null) => invoke<SaveResult>("daily_save", { text, base }),
  noteHide: () => invoke<void>("note_hide"),
  /** 選單與系統視窗也換成這種話，並告訴其他視窗 */
  appearance: (to: string) => invoke<void>("appearance", { to }),
  language: (to: Language) => invoke<void>("language", { to }),
  hotkey: () => invoke<boolean>("hotkey"),
  /** 清空前的樣子留在版本裡 */
  dailyClear: () => invoke<Wrote>("daily_clear"),
  dailyImage: (bytes: Uint8Array) => invoke<string>("daily_image", bytes),
  dailyFetch: (url: string) => invoke<string>("daily_fetch", { url }),
  dailyFile: (file: Incoming) => invoke<string>("daily_file", { file }),
  /** 剪貼簿或拖曳裡的圖片本身；沒有就是 null */
  dailyBoard: (drag: boolean) => invoke<string | null>("daily_board", { drag }),
  /** 內容來自哪個網頁；不是每個瀏覽器都會說 */
  dailySource: (drag: boolean) => invoke<string | null>("daily_source", { drag }),
  /** 從小紙回到原本的大小 */
  grow: () => invoke<void>("grow"),
  /** 從圓或小紙直接回到完整的視窗 */
  whole: () => invoke<void>("open_whole"),
  /** 真的結束；先存好再叫 */
  quit: () => invoke<void>("quit"),
  ballMenu: () => invoke<void>("ball_menu"),
  /** 收成一顆圓，或在圓旁邊打開小紙 */
  ball: (dock: Dock) => invoke<void>("ball", { dock }),
  /** 圓的視窗要裝下什麼；down、up 是紙往下或往上打開，會一起拿到鍵盤 */
  ballSize: (shape: Shape, right: boolean, focus = false) => invoke<void>("ball_size", { shape, right, focus }),
  /** 圓畫好了，替身可以退場 */
  ballHere: () => invoke<void>("ball_here"),
  ballGone: () => invoke<void>("ball_gone"),
  /** 回到剛才在用的程式 */
  ballBack: () => invoke<void>("ball_back"),
  /** 跟著滑鼠走，放開後靠到最近的一邊 */
  ballDrag: () => invoke<Dock | null>("ball_drag"),
  float: (on: boolean) => invoke<void>("float", { on }),
  initialPath: () => invoke<string | null>("initial_path"),
  open: (path: string) => invoke<Snapshot>("open_project", { path }),
  save: (root: string, doc: DocKind, text: string, base: string | null) =>
    invoke<SaveResult>("save", { root, doc, text, base }),
  analyze: (text: string, cards: unknown[]) => invoke<Analysis>("analyze", { text, cards }),
  compare: (left: string, right: string) => invoke<Comparison>("compare", { left, right }),
  importFile: (path: string) => invoke<string>("import_file", { path }),
  importBytes: (bytes: Uint8Array) => invoke<string>("import_bytes", bytes),
  stash: async (file: File, slot: number) =>
    invoke<string>("stash", new Uint8Array(await file.arrayBuffer()), { headers: { name: encodeURIComponent(file.name), slot: String(slot) } }),
  /** 右欄的網頁：打開、跟著那一格走（null 是藏起來）、關掉、全部登出 */
  webOpen: (url: string, at: Seat) => invoke<void>("web_open", { url, at }),
  webNow: () => invoke<WebPage | null>("web_now"),
  webPlace: (at: Seat | null) => invoke<void>("web_place", { at }),
  webGo: (way: "back" | "forward" | "reload") => invoke<void>("web_go", { way }),
  /** 先和這幾個網站連好 */
  webWarm: (origins: string[]) => invoke<void>("web_warm", { origins }),
  /** 使用者按了關閉；網頁可能先問。真的關了會有 `web-closed` */
  webLeave: () => invoke<void>("web_leave"),
  webClose: () => invoke<void>("web_close"),
  webForget: () => invoke<void>("web_forget"),
  openLink: (url: string) => invoke<void>("open_link", { url }),
  exportText: (dest: string, text: string) => invoke<void>("export_text", { dest, text }),
  exportBytes: (dest: string, bytes: Uint8Array) =>
    invoke<void>("export_bytes", bytes, { headers: { dest: encodeURIComponent(dest) } }),
  exportPdf: (dest: string, html: string, slides: boolean) => invoke<void>("export_pdf", { dest, html, slides }),
  exportDocx: (dest: string, text: string, images: Record<string, Png>, looks: { kinds: Style["kinds"]; inks: Look[] }) =>
    invoke<void>("export_docx", { dest, text, images, looks }),
  reveal: (path: string) => invoke<void>("reveal", { path }),
  importScan: () => invoke<string[]>("import_scan"),
  readPdf: (path: string) => invoke<Sent>("read_pdf", { path }).then(whole),
  importParse: (files: Incoming[]) => invoke<Parsed[]>("import_parse", { files }),
  importImage: (path: string) => invoke<Sent>("import_image", { path }).then(whole),
  importPlan: (targets: Target[], main: string) => invoke<ImportPlan>("import_plan", { targets, main }),
  importApply: (targets: Target[], base: string, main: string) => invoke<Snapshot>("import_apply", { targets, base, main }),
  importCancel: () => invoke<void>("import_cancel"),
  auditAssets: () => invoke<AssetInfo[]>("audit_assets"),
  discardAssets: (paths: string[]) => invoke<number>("discard_assets", { paths }),
  /** 在背後留底 */
  snapshot: () => invoke<boolean>("snapshot"),
  /** 留成看得見的一版；和已有的一樣就是 false */
  keepVersion: () => invoke<boolean>("keep_version"),
  /** 看得見的一版。id 是當時的紀錄；自己改過的那一版沒有 */
  versionAt: (path: string) => invoke<{ id: string | null; text: string }>("version_at", { path }),
  /** 用 Word 之類打開匯入時的原版 */
  openOriginal: (path: string) => invoke<void>("open_original", { path }),
  keep: (root: string, main: string | null, slides: string | null, label: string) => invoke<string>("keep", { root, main, slides, label }),
  history: () => invoke<HistoryItem[]>("history"),
  historyCompare: (id: string) => invoke<VersionCompare>("history_compare", { id }),
  rollback: (id: string, mainOnly: boolean) => invoke<Snapshot>("rollback", { id, mainOnly }),
  /** Word 原檔插件。留下剛匯入的那份；檔名與格式在 `src-tauri/src/original.rs` */
  originalKeep: (root: string, path: string) => invoke<void>("original_keep", { root, path }),
  originals: (root: string) => invoke<string[]>("originals", { root }),
  originalCheck: (root: string, name: string, text: string) => invoke<{ locked: string | null; fits: number; stuck: Place[] }>("original_check", { root, name, text }),
  /** 回傳有幾處仍是原檔的樣子 */
  originalSave: (root: string, name: string, text: string, dest: string, partial: boolean) => invoke<number>("original_save", { root, name, text, dest, partial }),
  /** Agent 插件。金鑰只進不出 */
  agentReady: (maker: Maker) => invoke<boolean>("agent_ready", { maker }),
  agentKey: (maker: Maker, key: string) => invoke<void>("agent_key", { maker, key }),
  agentModels: (link: ModelLink) => invoke<string[]>("agent_models", { link }),
  /** 回傳花了幾毫秒 */
  agentTest: (link: ModelLink) => invoke<number>("agent_test", { link }),
  agentStop: () => invoke<void>("agent_stop"),
  /** open：由它先說是回答還是改法（第一行 ANSWER 或 CHANGE）。改一段或寫一段；字來了就給，寫完回傳全文，以它為準。text 是空的就是寫新的。沒寫完會丟出錯 */
  agentWrite: (link: ModelLink, ask: { open: boolean; earlier: { how: string; reply: string }[]; text: string; how: string; title: string; outline: string; above: string; below: string }, words: (s: string) => void) => {
    const each = new Channel<string>();
    each.onmessage = words;
    return invoke<string>("agent_write", { link, ask, each });
  },
  agentTidy: (link: ModelLink, text: string, old: string, piece: (p: { at: number; before: string; after: string }) => void) => {
    const each = new Channel<{ at: number; before: string; after: string }>();
    each.onmessage = piece;
    return invoke<void>("agent_tidy", { link, text, old, each });
  },
};

/** 專案內圖片的顯示網址；遠端圖片一律不載入，回傳 null。version 依檔名給，只有真的變了的圖才重新載入 */
export function assetUrl(href: string, version: (name: string) => number): string | null {
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) return null;
  let path = href.replace(/^\.\//, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    /* 檔名本身含有 % */
  }
  return `${convertFileSrc(path, "canasset")}?v=${version(path.split("/").pop()!)}`;
}
