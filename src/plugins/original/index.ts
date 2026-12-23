import type { Plugin } from "../plugin";
import { back, keep } from "./back";
import { say } from "./words";

/** 匯入時留著 Word 原檔，之後把改過的字存回去。桌面那一半是 `src-tauri/src/original.rs`，怎麼放回去在 `crates/word-original` */
export const original: Plugin = { id: "original", name: () => say.name, about: () => say.about, note: () => say.note, filed: keep, exports: back };
