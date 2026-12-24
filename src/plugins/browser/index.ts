import type { Plugin } from "../plugin";
import { Options } from "./Options";
import { Web } from "./Web";
import { say } from "./words";

/** 正文右邊的網頁。桌面那一半是 `src-tauri/src/browser.rs` */
export const browser: Plugin = { id: "browser", name: () => say.name, about: () => say.about, note: () => say.note, Options, beside: { name: () => say.web, links: true, View: Web } };
