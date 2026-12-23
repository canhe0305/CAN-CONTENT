import { api, type Maker, type ModelLink } from "../../shared/api";
import { remember, type Imported } from "../plugin";
import { say } from "./words";

/** 名字與平常的網址；都可以改成別的。自訂的沒有預設 */
export const MAKERS: Record<Maker, { name: string; url: string }> = {
  gemini: { name: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  openai: { name: "OpenAI", url: "https://api.openai.com/v1" },
  deepseek: { name: "DeepSeek", url: "https://api.deepseek.com" },
  ollama: { name: "Ollama", url: "http://127.0.0.1:11434" },
  custom: { name: "", url: "" },
};

/** 用哪一家、各家的網址與模型。金鑰在系統的鑰匙圈裡，不在這裡 */
export const choice = remember<{ maker: Maker; urls: Partial<Record<Maker, string>>; models: Partial<Record<Maker, string>> }>("agent", { maker: "gemini", urls: {}, models: {} }, (c) => c.maker in MAKERS);

export function linkOf({ maker, urls, models } = choice.read()): ModelLink {
  return { maker, url: urls[maker] ?? MAKERS[maker].url, model: models[maker] ?? "" };
}

/** 剛匯入的文字先給人看，整理好一段才換一段。回傳有沒有動到 */
export async function tidyImport({ editor, old, notify }: Imported): Promise<boolean> {
  const link = linkOf();
  if (!link.model) return notify(say.noModelYet), false;
  const tidy = editor.tidy();
  let last = Promise.resolve();
  let why = "";
  try {
    await api.agentTidy(link, editor.text(), old, (piece) => {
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
