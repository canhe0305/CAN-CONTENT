import type { Editor } from "../editor/editor";
import { api, type Maker } from "../shared/api";
import { say } from "../shared/language";

/** Agent 插件：匯入後順手整理段落。預設關著；金鑰在系統的鑰匙圈裡，這裡只記要用哪一家 */
export type Agent = { on: boolean; maker: Maker; models: Partial<Record<Maker, string>> };
export const MAKERS: Record<Maker, string> = { gemini: "Gemini", openai: "GPT", deepseek: "DeepSeek", ollama: "Ollama" };

const KEY = "agent";
export function agent(): Agent {
  const none: Agent = { on: false, maker: "gemini", models: {} };
  try {
    const kept = { ...none, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    return kept.maker in MAKERS ? kept : none;
  } catch {
    return none;
  }
}
export function keep(next: Agent) {
  localStorage.setItem(KEY, JSON.stringify(next));
}

/** 剛匯入的文字先給人看，整理好一段才換一段。old 是匯入前就有的，不動。回傳有沒有動到 */
export async function tidyImport(editor: Editor, old: string, notify: (text: string, undo?: () => void) => void): Promise<boolean> {
  const { on, maker, models } = agent();
  const model = models[maker];
  if (!on || !model) return false;
  const tidy = editor.tidy();
  let last = Promise.resolve();
  let why = "";
  try {
    await api.agentTidy(maker, model, editor.text(), old, (piece) => {
      if (!tidy.working) return void api.agentStop();
      last = last.then(() => tidy.apply(piece));
    });
  } catch (e) {
    why = String(e);
  }
  await last;
  // 離開了這份文件，或已經按 ⌘Z 收回
  if (!tidy.working) return false;
  await tidy.finish();
  if (why) notify(say.tidyFailed(why), tidy.count ? () => tidy.undo() : undefined);
  else if (tidy.count) notify(say.tidied(tidy.count), () => tidy.undo());
  return tidy.count > 0;
}
