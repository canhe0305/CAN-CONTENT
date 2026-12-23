import { api, type Maker } from "../../shared/api";
import { remember, type Imported } from "../plugin";
import { say } from "./words";

export const MAKERS: Record<Maker, string> = { gemini: "Gemini", openai: "GPT", deepseek: "DeepSeek", ollama: "Ollama" };

/** 用哪一家、各家用哪個模型。金鑰在系統的鑰匙圈裡，不在這裡 */
export const choice = remember<{ maker: Maker; models: Partial<Record<Maker, string>> }>("agent", { maker: "gemini", models: {} }, (c) => c.maker in MAKERS);

/** 剛匯入的文字先給人看，整理好一段才換一段。回傳有沒有動到 */
export async function tidyImport({ editor, old, notify }: Imported): Promise<boolean> {
  const { maker, models } = choice.read();
  const model = models[maker];
  if (!model) return false;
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
