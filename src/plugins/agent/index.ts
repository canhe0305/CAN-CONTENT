import type { Plugin } from "../plugin";
import { Options } from "./Options";
import { tidyImport } from "./tidyImport";
import { say } from "./words";

/** 匯入後請模型整理段落。桌面那一半是 `src-tauri/src/agent.rs`，逐字比對在 `crates/core/src/tidy.rs` */
export const agent: Plugin = { id: "agent", name: () => say.name, about: () => say.about, note: () => say.note, Options, afterImport: tidyImport };
