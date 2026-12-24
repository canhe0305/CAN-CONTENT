import { useSyncExternalStore } from "react";
import { MORE } from "./languages";

/**
 * 介面說的兩種話。每一句寫成 [中文, English]，少了一邊就編譯不過；要數字或名字的寫成函式。
 * 只有介面的字在這裡：使用者的文件、版本名稱與檔案格式都不受影響。Rust 那邊的在 `language.rs`。
 */
export type Language = "zh" | "en" | (string & {});
/** 可以選的語言，都用自己的名字。別人翻譯的從 `languages/` 來 */
export const NAMES: Record<Language, string> = { zh: "繁體中文", en: "English", ...Object.fromEntries(Object.entries(MORE).map(([k, l]) => [k, l.name])) };
/** 給瀏覽器看的語言代號，選字型與斷行用 */
export const tagOf = (l: Language) => (l === "zh" ? "zh-Hant" : l);

type Line = string | ((...args: never[]) => string);
type Pair = readonly [zh: string, en: string] | readonly [zh: (...args: never[]) => string, en: (...args: never[]) => string];
const lines = <T extends Record<string, Pair>>(all: T) => all;
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

export const LINES = lines({
  // 到處都用
  text: ["正文", "Text"],
  slides: ["投影片", "Slides"],
  /** 以前的每一刻 */
  goBack: ["回到之前", "Go back to earlier"],
  settings: ["設置", "Settings"],
  general: ["一般", "General"],
  notes: ["備註", "Notes"],
  image: ["圖片", "Image"],
  import: ["匯入", "Import"],
  export: ["匯出", "Export"],
  close: ["關閉", "Close"],
  cancel: ["取消", "Cancel"],
  open: ["打開", "Open"],
  undo: ["復原", "Undo"],
  delete: ["刪除", "Delete"],
  find: ["尋找", "Find"],
  title: ["標題", "Title"],
  newSlide: ["新增一頁", "New slide"],
  originalColor: ["原色", "Default color"],
  saveFailed: [(why: string) => `儲存失敗：${why}`, (why: string) => `Couldn’t save: ${why}`],
  comma: ["，", ", "],

  // 頂欄
  saving: ["儲存中", "Saving…"],
  unsaved: ["未儲存", "Not saved"],
  saveError: ["儲存失敗", "Couldn’t save"],
  openFolder: ["開啟資料夾", "Open folder"],
  newDeck: ["新簡報", "New slides"],
  newDocument: ["新文件", "New document"],
  home: ["回首頁", "Back to all documents"],
  toggleTree: ["顯示或收合資料夾", "Show or hide folders"],
  newNote: ["新筆記", "New note"],
  newSubfolder: ["新資料夾", "New folder"],
  renameEntry: ["重新命名", "Rename"],
  moveToTrash: ["移到垃圾桶", "Move to Trash"],
  compareSelected: [(n: number) => `並排對照（${n} 篇）`, (n: number) => `Compare side by side (${n})`],
  compareWithCurrent: ["放到旁邊對照", "Compare side by side"],
  mergeIntoCurrent: ["併入目前這篇", "Merge into current"],
  mergeIntoNew: ["合併成新筆記", "Merge into new note"],
  mergeNewName: ["合併稿", "Merged"],
  stopped: ["畫面出了問題", "Something went wrong"],
  reopen: ["重新打開", "Reopen"],
  reopened: ["畫面剛才出了問題，已經重新打開", "Something went wrong, so the document was reopened"],
  emptyFolder: ["這個資料夾還是空的", "This folder is empty"],
  treeLabel: ["檔案", "Files"],
  documentName: ["文檔的名字", "Document name"],
  minutes: [(n: number) => `約 ${n} 分鐘`, (n: number) => `About ${n} min to read`],
  words: [(n: number) => `${n.toLocaleString()} 字`, (n: number) => many(n, "word")],
  present: ["放映", "Present"],

  // 下方的提示
  conflict: [(file: string) => `${file} 在別處被修改，而這裡也有未儲存的內容。`, (file: string) => `${file} was changed elsewhere, and you have unsaved changes here.`],
  takeTheirs: ["載入外部版本", "Use theirs"],
  keepMine: ["保留這裡的內容", "Keep mine"],
  retry: ["重試", "Try again"],
  slidesUnreadable: ["slides.json 目前無法解析，可能正在被其他工具寫入。檔案未被改動，修復後會自動載入。", "slides.json can’t be read right now. Another tool may be writing to it. The file is untouched and will load once it’s valid."],
  exported: [(name: string, note: string) => `已匯出 ${name}。${note}`, (name: string, note: string) => `Exported ${name}${note && `. ${note}`}`],
  showFile: ["顯示檔案", "Show file"],
  settleFirst: [(file: string) => `請先處理 ${file} 的外部修改`, (file: string) => `First choose which version of ${file} to keep`],
  fileSaveFailed: [(file: string, why: string) => `${file} 儲存失敗：${why}`, (file: string, why: string) => `Couldn’t save ${file}: ${why}`],
  hotkeyTaken: ["⌥D 已經被別的程式用掉", "Another app is already using ⌥D"],
  notFound: [(what: string) => `找不到 ${what}`, (what: string) => `Can’t find ${what}`],
  restored: ["已還原", "Restored"],
  imported: ["已匯入", "Imported"],

  // 插件（每個插件自己的字在它的資料夾裡）
  plugins: ["插件", "Plug-ins"],

  // 收不了的檔案、圖片與修改
  oldFormat: [(name: string) => `${name} 是舊格式，請先另存為 .docx 或 .pptx`, (name: string) => `${name} is in an old format. Save it as .docx or .pptx first.`],
  unreadable: [(name: string) => `無法解析 ${name}`, (name: string) => `Can’t read ${name}`],
  beforeEdit: ["修改前", "Before the change"],
  sourceText: ["正文原文", "From the text"],
  chooseImages: ["選擇圖片", "Choose images"],
  images: ["圖片", "Images"],
  documents: ["文件", "Documents"],

  // 設置
  documentSettings: ["這份文件", "This document"],
  language: ["語言", "Language"],
  importFiles: ["匯入文件", "Import files"],
  draftFromSlides: ["由投影片產生正文", "Create text from slides"],
  checkImages: ["檢查圖片", "Check images"],
  noImages: ["沒有圖片", "No images"],
  orphan: ["沒有用到", "Not used"],
  usedBefore: ["以前用到", "Used before"],
  usedBeforeHint: ["移走後，回到之前會缺圖", "Going back would lack these images"],
  inUse: ["使用中", "In use"],
  toTrash: ["移到垃圾桶", "Move to Trash"],
  trashed: [(n: number) => `已移到垃圾桶　${n}`, (n: number) => `Moved ${many(n, "image")} to the Trash`],
  differing: ["比對時不同的字", "Color for differences"],

  // Daily
  pageWidth: ["頁面寬度", "Page width"],
  pageNarrow: ["窄", "Narrow"],
  pageMedium: ["適中", "Medium"],
  pageWide: ["寬", "Wide"],
  pageFull: ["滿版", "Full"],
  ownWidth: [(n: number) => `自己拖的（${n}）`, (n: number) => `Custom (${n})`],
  dragWidth: ["拖動調整寬度，點兩下還原", "Drag to resize, double-click to reset"],
  askAgent: ["問 AI", "Ask AI"],
  appearance: ["黑白模式", "Appearance"],
  light: ["白", "Light"],
  dark: ["黑", "Dark"],
  asSystem: ["跟著系統", "Match system"],
  autosave: ["自動保存", "Autosave"],
  rightAway: ["一停筆就存", "When you pause"],
  everySeconds: [(n: number) => (n < 60 ? `每 ${n} 秒` : "每分鐘"), (n: number) => (n < 60 ? `Every ${n} seconds` : "Every minute")],
  undoSteps: ["撤回次數", "Undo steps"],
  times: [(n: number) => `${n} 次`, (n: number) => `${n}`],
  dailyPlace: ["Daily 放在", "Keep Daily in"],
  pin: ["一直置頂", "Keep on top"],
  unpin: ["取消一直置頂", "Stop keeping on top"],
  openDailyHere: ["在 CAN CONTENT 打開 Daily", "Open Daily in CAN CONTENT"],
  openDaily: ["打開 Daily", "Open Daily"],
  openApp: ["打開 CAN CONTENT", "Open CAN CONTENT"],
  toCircle: ["縮成圓", "Shrink to a circle"],
  grow: ["放大", "Back to full size"],
  clear: ["清空", "Clear"],
  bringBack: ["收回", "Bring back"],
  putInText: ["放進正文", "Put in text"],
  noTextIn: [(name: string) => `${name} 裡沒有文字`, (name: string) => `${name} has no text`],
  cantTake: [(name: string) => `收不了 ${name}`, (name: string) => `Can’t add ${name}`],
  because: [(name: string, why: string) => `${name}：${why}`, (name: string, why: string) => `${name}: ${why}`],
  imageLost: ["有圖片沒能存下來", "Some images couldn’t be saved"],
  nothingToTake: ["這裡面沒有可以收的內容", "There’s nothing here to add"],
  dailySaveFailed: [(why: string) => `Daily 儲存失敗：${why}`, (why: string) => `Couldn’t save Daily: ${why}`],

  // 正文
  startWriting: ["開始寫", "Start writing"],
  replace: ["取代", "Replace"],
  replaceAll: ["全部取代", "Replace all"],
  selectAll: ["全選", "Select all"],
  heading: [(n: number) => `標題 ${n}`, (n: number) => `Heading ${n}`],
  textStyle: ["文字", "Text"],
  level: ["層級", "Level"],
  body: ["內文", "Body"],
  allLikeThis: [
    (kind: string) => `所有${kind === "a" ? "連結" : kind === "p" ? "內文" : ` ${kind.toUpperCase()} `}都這樣`,
    (kind: string) => `Apply to all ${kind === "a" ? "links" : kind === "p" ? "body text" : kind.toUpperCase()}`,
  ],
  insertImage: ["插入圖片", "Insert image"],
  insertTable: ["插入表格", "Insert table"],
  cut: ["剪下", "Cut"],
  copy: ["拷貝", "Copy"],
  paste: ["貼上", "Paste"],
  addRow: ["加一行", "Add row"],
  addColumn: ["加一欄", "Add column"],
  rowAbove: ["上面加一行", "Add row above"],
  rowBelow: ["下面加一行", "Add row below"],
  columnLeft: ["左邊加一欄", "Add column left"],
  columnRight: ["右邊加一欄", "Add column right"],
  deleteRow: ["刪除這一行", "Delete row"],
  deleteColumn: ["刪除這一欄", "Delete column"],
  deleteTable: ["刪除表格", "Delete table"],
  size: ["字號", "Size"],
  smaller: ["縮小", "Smaller"],
  larger: ["放大", "Larger"],
  color: ["顏色", "Color"],
  customColor: ["自選顏色", "Custom color"],
  red: ["紅", "Red"],
  orange: ["橙", "Orange"],
  yellow: ["黃", "Yellow"],
  green: ["綠", "Green"],
  teal: ["青", "Teal"],
  blue: ["藍", "Blue"],
  purple: ["紫", "Purple"],
  gray: ["灰", "Gray"],

  // 首頁與選位置
  date: [
    (d: Date, old: boolean) => `${old ? `${d.getFullYear()} 年 ` : ""}${d.getMonth() + 1} 月 ${d.getDate()} 日`,
    (d: Date, old: boolean) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: old ? "numeric" : undefined }),
  ],
  yesterday: ["昨天", "Yesterday"],
  takenOff: [(name: string) => `已從首頁拿掉「${name}」，檔案還在原處`, (name: string) => `Removed “${name}” from this page. The files are still in place.`],
  takeOff: ["從首頁拿掉", "Remove from this page"],
  folder: ["資料夾", "Folder"],
  takeAway: ["從這裡拿掉", "Remove from this list"],
  takeAwayHint: ["從這裡拿掉，檔案不動", "Remove from this list. The files stay."],
  newFolderMenu: ["新資料夾…", "New folder…"],
  showInFinder: ["顯示位置", "Show in Finder"],
  systemDialog: ["系統視窗…", "Use Finder…"],
  newFolder: ["新資料夾", "New folder"],
  openThis: [(name: string) => `打開「${name}」`, (name: string) => `Open “${name}”`],
  folderName: ["新資料夾的名稱", "New folder name"],
  create: ["建立", "Create"],

  // 投影片
  small: ["小", "Small"],
  medium: ["中", "Medium"],
  large: ["大", "Large"],
  sourceModified: ["原文已更新", "Source text changed"],
  sourceSplit: ["原文已拆段", "Source text was split"],
  sourceMissing: ["原文已移除", "Source text removed"],
  layout: ["布局", "Layout"],
  cover: ["封面", "Cover"],
  textOnly: ["文字", "Text"],
  split: ["圖文", "Text and image"],
  grid: ["卡片", "Cards"],
  quote: ["引言", "Quote"],
  position: ["位置", "Position"],
  left: ["靠左", "Left"],
  center: ["置中", "Center"],
  right: ["靠右", "Right"],
  top: ["靠上", "Top"],
  middle: ["置中", "Middle"],
  bottom: ["靠下", "Bottom"],
  newSlideHere: ["在這裡新增一頁", "New slide here"],
  toSource: ["捲到這一頁的出處", "Go to this slide’s source"],
  useThis: ["改用這一段", "Use this paragraph"],
  putOnSlide: ["放進投影片", "Put on a slide"],
  takeOut: [(n: number) => `從第 ${n} 頁拿出來`, (n: number) => `Take off slide ${n}`],
  asOneSlide: ["合成一頁", "One new slide"],
  asNewSlide: ["新的一頁", "New slide"],
  onSlide: [(n: number) => `第 ${n} 頁的內容`, (n: number) => `Slide ${n}`],
  inNotes: [(n: number) => `第 ${n} 頁的備註`, (n: number) => `Slide ${n} notes`],
  slide: [(n: number) => `第 ${n} 頁`, (n: number) => `Slide ${n}`],
  deleteSlideN: [(n: number) => `刪除第 ${n} 頁`, (n: number) => `Delete slide ${n}`],
  deleteSlide: ["刪除這一頁", "Delete slide"],
  overflow: ["超出畫面", "Doesn’t fit"],
  splitInTwo: ["拆成兩頁", "Split in two"],
  textColor: ["文字色", "Text color"],
  background: ["底色", "Background"],
  onEverySlide: ["每頁都用", "Use on all slides"],
  attribution: ["出處", "Attribution"],
  removeImage: [(n: number) => `移除圖片 ${n}`, (n: number) => `Remove image ${n}`],
  /** 兩個輸入格夾在中間 */
  showLines: ["顯示第", "Show lines"],
  toLine: ["至", "to"],
  ofLines: [(n: number) => `行，共 ${n} 行`, (n: number) => `of ${n}`],
  firstLine: ["起始行", "First line"],
  lastLine: ["結束行", "Last line"],
  relink: ["重新關聯", "Link again"],
  keepAsIs: ["保留", "Keep as is"],
  keepSlide: ["保留這頁的內容", "Keep what’s on the slide"],
  takeNew: ["採用新的正文", "Use the new text"],
  takeNewSplit: ["採用新的正文，拆成兩頁", "Use the new text, on two slides"],
  piece: ["這一塊", "This item"],
  everyTitle: ["每頁標題都這樣", "Apply to all titles"],
  wholeSlide: ["這一頁都這樣", "Apply to whole slide"],
  resetLook: ["恢復原樣", "Reset style"],
  toNotes: ["移到備註", "Move to notes"],
  offSlide: ["從這一頁拿掉", "Remove from slide"],
  slideTitle: ["這一頁的標題", "Slide title"],
  slideText: ["這一頁的文字", "Slide text"],

  // 版本與對照
  reference: ["參考", "Reference"],
  keepVersion: ["留成一版", "Keep as a version"],
  nothingNew: ["和已有的一版一樣", "Same as a version you already have"],
  earlier: [(n: number) => `更早的 ${n} 版`, (n: number) => `${n} earlier`],
  originalFile: [(kind: string) => `${kind} 原版`, (kind: string) => `${kind} original`],
  duplicate: ["複製一份", "Duplicate"],
  today: ["今天", "Today"],
  beforeDelete: ["刪除前", "Before deleting"],
  beforeImport: ["匯入前", "Before importing"],
  afterImport: ["匯入後", "After importing"],
  beforeRestore: ["還原前", "Before restoring"],
  afterRestore: ["還原後", "After restoring"],
  beforeOutside: ["外部修改前", "Before an outside change"],
  allMoments: ["回到清單", "Back to the list"],
  newer: ["晚一點", "Later"],
  older: ["早一點", "Earlier"],
  name: ["名稱", "Name"],
  save: ["保存", "Save"],
  damaged: [" 已損壞", " Damaged"],
  restore: ["還原", "Restore"],
  restoreAll: ["全部還原", "Restore all"],
  swap: ["和正文對調", "Swap with text"],
  dropAdded: ["拿掉新加的這段", "Remove this new paragraph"],
  putBack: ["換回這段", "Put this back"],
  copyToText: ["抄進正文", "Copy to text"],

  // 匯入與匯出
  webPage: ["網頁", "Web page"],
  webSlides: ["可放映網頁", "Web slideshow"],
  slidesSuffix: ["-投影片", "-slides"],
  exportAs: [(what: string, format: string) => `匯出${what}為 ${format}`, (what: string, format: string) => `Export ${what} as ${format}`],
  exporting: ["匯出中…", "Exporting…"],
  exportFailed: [(why: string) => `匯出失敗：${why}`, (why: string) => `Couldn’t export: ${why}`],
  brokenLinks: [(n: number) => `有 ${n} 個內部連結找不到對應位置，已轉為純文字。`, (n: number) => (n === 1 ? "One internal link had no target and is now plain text." : `${n} internal links had no target and are now plain text.`)],
  beside: ["並排", "Side by side"],
  skip: ["略過", "Skip"],
  importing: ["正在匯入", "Importing"],
  reading: [(name: string) => `正在讀取 ${name}`, (name: string) => `Reading ${name}`],
  chooseFiles: ["選擇文件", "Choose files"],
  destination: [(name: string) => `${name} 的去處`, (name: string) => `Where to put ${name}`],
  mix: [(same: number, changed: number, fresh: number) => `相同 ${same}，改寫過 ${changed}，新的 ${fresh}`, (same: number, changed: number, fresh: number) => `${same} the same, ${changed} rewritten, ${fresh} new`],
  addFiles: ["加入檔案", "Add files"],
  noTextFound: ["沒有讀到文字", "No text found"],
  alreadyIn: ["正文裡已經有了", "The text already has all of this"],
  besideN: [(n: number) => `並排 ${n}`, (n: number) => `${n} side by side`],
  slidesN: [(n: number) => `投影片 ${n} 頁`, (n: number) => many(n, "slide")],
  imagesN: [(n: number) => `圖片 ${n}`, (n: number) => many(n, "image")],
  ate: [(size: string) => `吞掉 ${size}`, (size: string) => `Stripped ${size}`],
  kept: [(size: string) => `留下 ${size}`, (size: string) => `Kept ${size}`],
  fontsN: [(n: number) => `字體 ${n}`, (n: number) => many(n, "font")],
  sizesN: [(n: number) => `字號 ${n}`, (n: number) => many(n, "size")],
  colorsN: [(n: number) => `顏色 ${n}`, (n: number) => many(n, "color")],
  stylesN: [(n: number) => `樣式 ${n}`, (n: number) => many(n, "style")],
  imageLoadFailed: ["圖片無法載入", "An image couldn’t be loaded"],
  pdfGuess: ["PDF 不記錄段落與表格，內容由版面推斷，請核對", "PDFs don’t record paragraphs or tables. These were worked out from the layout, so please check them."],
  pdfScanned: [(pages: number[]) => `第 ${pagesZh(pages)}是掃描影像，文字可能不完整`, (pages: number[]) => `${pagesEn(pages)} scanned; some text may be missing`],
  pdfMath: [(pages: number[]) => `第 ${pagesZh(pages)}有公式，符號可能錯亂`, (pages: number[]) => `Check the formulas on ${pagesEn(pages, true)}; symbols may be wrong`],
  pdfVector: [(pages: number[]) => `第 ${pagesZh(pages)}有向量圖，不會匯入`, (pages: number[]) => `Vector drawings on ${pagesEn(pages, true)} won’t be imported`],
  pdfLost: [(n: number) => `${n} 張圖片無法讀取，已略過`, (n: number) => `Skipped ${many(n, "image")} that couldn’t be read`],
  missingFile: [(name: string) => `缺少 ${name}`, (name: string) => `${name} is missing`],
  locked: ["檔案有密碼保護", "This file is password-protected"],
  pdfFailed: [(why: string) => `PDF 無法解析：${why}`, (why: string) => `Can’t read this PDF: ${why}`],
});

function pagesZh(n: number[]) {
  return n.length > 6 ? `${n.slice(0, 6).join("、")} 等 ${n.length} 頁` : `${n.join("、")} 頁`;
}
/** inside：在句子中間 */
function pagesEn(n: number[], inside = false) {
  const list = n.length > 6 ? `${n.slice(0, 6).join(", ")} and ${n.length - 6} more` : n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : `${n[0]}`;
  const name = `${inside ? "page" : "Page"}${n.length > 1 ? "s" : ""} ${list}`;
  return inside ? name : `${name} ${n.length > 1 ? "are" : "is"}`;
}

type Said<T extends Line> = T extends string ? string : T;
type Spoken<T extends Record<string, Pair>> = { readonly [K in keyof T]: Said<T[K][0]> };
export type Words = Spoken<typeof LINES>;
const pick = (n: 0 | 1) => Object.fromEntries(Object.entries(LINES).map(([k, pair]) => [k, pair[n]])) as unknown as Words;
const english = pick(1);
/** 還沒翻到的句子先說英文 */
const WORDS: Record<Language, Words> = { zh: pick(0), en: english, ...Object.fromEntries(Object.entries(MORE).map(([k, l]) => [k, { ...english, ...l.lines }])) };

const KEY = "language";
/** 選過就照選的，沒選過就跟著系統 */
function chosen(): Language {
  try {
    const kept = localStorage.getItem(KEY);
    if (kept && Object.hasOwn(NAMES, kept)) return kept;
  } catch {
    /* 沒有地方記 */
  }
  // 會讀中文的人常把系統設成英文：清單裡有中文就用中文。
  // 真機的網頁只拿得到第一個語言，整份清單由 `src-tauri/src/language.rs` 先看過
  const told = (globalThis as { readsChinese?: boolean }).readsChinese;
  if (told !== undefined) return told ? "zh" : "en";
  const reads = globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? ""];
  return reads.some((l) => /^zh\b/i.test(l)) ? "zh" : "en";
}

let now = chosen();
/** 現在說的話；換語言時整組換掉，所以要用的時候才讀 */
export let say: Words = WORDS[now];
export const language = () => now;

/** 一個插件自己的字：格式和 LINES 一樣，用法和 `say` 一樣，每次讀都是現在的語言。more 是別的語言，沒翻到的說英文 */
export function words<T extends Record<string, Pair>>(all: T, more: { [code: string]: Partial<Spoken<T>> } = {}): Spoken<T> {
  const own = {};
  for (const [name, [zh, en]] of Object.entries(all)) Object.defineProperty(own, name, { enumerable: true, get: () => (now === "zh" ? zh : (more[now]?.[name] ?? en)) });
  return own as Spoken<T>;
}

const listeners = new Set<() => void>();
export function onLanguage(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
/** 換成這種話，畫面馬上跟著換 */
export function speak(next: Language) {
  if (typeof document !== "undefined") document.documentElement.lang = tagOf(next);
  if (next === now) return;
  now = next;
  say = WORDS[next];
  listeners.forEach((f) => f());
}
/** 使用者選的，下次也是 */
export function choose(next: Language) {
  localStorage.setItem(KEY, next);
  speak(next);
}

/** 用了 `say` 的畫面，最外層和 memo 過的都要叫一次 */
export const useLanguage = () => useSyncExternalStore(onLanguage, language);

/** 檔名是看得見的一版；檔名由 `versions.rs` 取，換過語言的兩種都認得 */
export const isVersion = (name: string) => /^(版本|Version) \d+$/.test(name);
