import { api } from "../../shared/api";
import type { Extra } from "../../shared/extra";
import { say as words } from "../../shared/language";
import { plainText } from "../../shared/render";
import type { Filed, Opened } from "../plugin";
import { say } from "./words";

/** 清單上不露出 Markdown 的符號，也不露出註腳的編號 */
const plain = (md: string) => plainText(md.replace(/\[\^[^\]]+\]:?/g, "")) || (/!\[/.test(md) ? words.image : md);

/** 剛匯入的 Word 原封不動留一份。一份留不下，其餘照留 */
export async function keep({ root, files }: Filed): Promise<void> {
  const lost: string[] = [];
  for (const path of files.filter((f) => /\.docx$/i.test(f)))
    await api.originalKeep(root, path).catch((e) => lost.push(say.notKept(path.split(/[\\/]/).pop()!, String(e))));
  if (lost.length) throw lost.join("　");
}

/** 留著幾份原檔，匯出選單就多幾項 */
export async function back({ root }: Opened): Promise<Extra[]> {
  return (await api.originals(root)).map((file) => ({
    title: say.back,
    item: file.replace(/\.docx$/i, ""),
    name: file,
    kind: "Word",
    ext: "docx",
    async check(text) {
      const { locked, fits, stuck } = await api.originalCheck(root, file, text);
      if (!stuck.length) return null;
      // 整份鎖住時原因都一樣，標題說過就不重複
      const places = stuck.map(({ line, text, why }) => ({ line, text: plain(text), why: locked ? "" : why }));
      return { title: locked ?? say.stuck(places.length), places, rest: !locked && fits ? say.rest(fits) : null };
    },
    async write(text, dest, rest) {
      const left = await api.originalSave(root, file, text, dest, rest);
      return left ? say.left(left) : "";
    },
  }));
}
