import type { ReactNode } from "react";
import type { Editor } from "../editor/editor";
import type { Extra } from "../shared/extra";

/** 剛匯入的這一次 */
export type Imported = {
  editor: Editor;
  /** 匯入前就有的字，不動；新文件是空的 */
  old: string;
  /** 下方說一句話；給了 undo 就多一個「復原」 */
  notify: (text: string, undo?: () => void) => void;
};

/** 使用者在正文裡把插件叫出來 */
export type Summoned = {
  editor: Editor;
  /** 選完字自己出現的：先不搶鍵盤，使用者點了它或按 ⌘J 才算叫它 */
  quiet: boolean;
  /** 正在等它，或有改法還沒決定：這時選別的字不會把這一格換掉 */
  hold: (on: boolean) => void;
  /** 要換掉原文之前叫：先留底。沒留成就不能動 */
  replacing: () => Promise<void>;
  /** 下方說一句話；lasting 會一直留著，直到下一句 */
  notify: (text: string, undo?: () => void, lasting?: boolean) => void;
  /** 收起來，游標回到正文 */
  close: () => void;
};

/** 放在正文右邊的那一欄 */
export type Beside = {
  /** 文件裡點了的連結；每點一次 turn 就大一點 */
  go: { url: string; turn: number } | null;
  notify: (text: string) => void;
  fail: (e: unknown) => void;
  /** 收起這一欄 */
  close: () => void;
};

/** 剛寫好的一次匯入：哪一份文件，和字進了正文的檔案 */
export type Filed = { root: string; files: string[] };
/** 開著的文件 */
export type Opened = { root: string };

/** 一個插件。開關由設置畫、由這裡記，插件不用管自己開著沒有：關著時下面的都不會被叫到 */
export type Plugin = {
  /** 和資料夾同名；也是 localStorage 的名字，用了就不能改 */
  id: string;
  /** 開關旁的名字；寫成函式，換語言才會跟著換 */
  name: () => string;
  /** 描述：做什麼，一句話 */
  about: () => string;
  /** 註明：打開前該知道的。先說連不連網，再說花不花錢、東西留在哪裡、做不到什麼 */
  note: () => string;
  /** 打開後，開關下面多出來的東西 */
  Options?: () => ReactNode;
  /** 匯入確認了、文件也寫好了，畫面還沒換過去；做完匯入視窗才收，所以要快。出錯只會說一聲，不影響匯入 */
  filed?: (now: Filed) => Promise<void>;
  /** 每次打開匯出選單時問：這份文件要多哪幾項 */
  exports?: (now: Opened) => Promise<Extra[]>;
  /** 按 ⌘J、右鍵或選取旁的圓點叫出來的那一格。只有一個插件能有 */
  Summon?: (now: Summoned) => ReactNode;
  /** 正文右邊的一欄，頂欄多一個同名的按鈕。links：文件裡的網址也交給它。只有一個插件能有 */
  beside?: { name: () => string; links?: boolean; View: (now: Beside) => ReactNode };
  /** 匯入完成、文字已經在畫面上之後。回傳有沒有動到正文 */
  afterImport?: (now: Imported) => Promise<boolean>;
};

function stored(id: string): Record<string, unknown> {
  try {
    return { ...JSON.parse(localStorage.getItem(id) ?? "{}") };
  } catch {
    return {};
  }
}
const store = (id: string, part: object) => localStorage.setItem(id, JSON.stringify({ ...stored(id), ...part }));

/** 預設都關著 */
export const isOn = (id: string) => stored(id).on === true;
export const turn = (id: string, on: boolean) => store(id, { on });

/** 插件自己要記的選擇，和開關放在同一格。讀到不合用的就當沒選過；密碼與金鑰不能放這裡 */
export function remember<T extends object>(id: string, none: T, fits: (kept: T) => boolean = () => true) {
  return {
    read(): T {
      const kept = { ...none, ...stored(id) };
      return fits(kept) ? kept : none;
    },
    write: (part: Partial<T>) => store(id, part),
  };
}
