import { api, isDocument } from "../shared/api";
import { say } from "../shared/language";
import { escape, fromPlain, toMarkdown, web } from "../shared/paste";

/** 拖來或貼上的東西；要在事件當下讀完 */
export type Grabbed = { files: File[]; html: string; text: string; drag: boolean };
export const read = (dt: DataTransfer, drag: boolean): Grabbed => ({ files: [...dt.files], html: dt.getData("text/html"), text: dt.getData("text/plain"), drag });

const bytes = async (src: string) => new Uint8Array(await (await fetch(src)).arrayBuffer());

/** 變成可以寫進 Daily 的 Markdown；problems 是收不進來的 */
export async function take(g: Grabbed): Promise<{ text: string; problems: string[] }> {
  const problems: string[] = [];
  const out: string[] = [];
  const picture = (path: string) => `![](${path})`;
  if (g.files.length) {
    for (const [i, f] of g.files.entries()) {
      try {
        if (f.type.startsWith("image/")) out.push(picture(await api.dailyImage(new Uint8Array(await f.arrayBuffer())).catch((e) => (g.files.length === 1 ? (api.dailyBoard(g.drag).then((p) => p ?? Promise.reject(e))) : Promise.reject(e)))));
        else if (isDocument(f.name)) {
          const path = await api.stash(f, i);
          const pdf = /\.pdf$/i.test(f.name) ? await (await import("../transfer/pdf")).parsePdf(await f.arrayBuffer()) : {};
          const text = await api.dailyFile({ path, ...pdf });
          if (text.trim()) out.push(`**${escape(f.name.replace(/\.[^.]+$/, ""))}**\n\n${text.trim()}`);
          else problems.push(say.noTextIn(f.name));
        } else problems.push(say.cantTake(f.name));
      } catch (e) {
        problems.push(say.because(f.name, String(e)));
      }
    }
    void api.importCancel().catch(() => {});
    return { text: out.join("\n\n"), problems };
  }
  const images: { src: string; alt: string }[] = [];
  let text = g.html ? toMarkdown(g.html, (src, alt) => (/^(https?:|data:image\/|blob:)/i.test(src) ? `\u0001${images.push({ src, alt }) - 1}\u0001` : "")) : "";
  for (const [i, { src, alt }] of images.entries()) {
    let to = "";
    try {
      to = picture(/^https?:/i.test(src) ? await api.dailyFetch(src) : await api.dailyImage(await bytes(src)));
    } catch {
      // 下載不到就看看拖曳裡有沒有圖片本身，再不行留個連結
      const own = images.length === 1 ? await api.dailyBoard(g.drag).catch(() => null) : null;
      to = own ? picture(own) : web(src) ? `[${escape(alt.trim()) || say.image}](${web(src)})` : "";
      if (!own) problems.push(say.imageLost);
    }
    text = text.replace(`\u0001${i}\u0001`, () => to);
  }
  text = text.trim() || fromPlain(g.text);
  // PowerPoint 的物件沒有文字，只帶著一張圖
  if (!text) {
    const own = await api.dailyBoard(g.drag);
    if (own) text = picture(own);
  }
  if (!text) return { text, problems: problems.length ? problems : [say.nothingToTake] };
  const from = await api.dailySource(g.drag).catch(() => null);
  if (from && web(from) && !text.includes(from)) text += `\n\n[${new URL(from).hostname.replace(/^www\./, "")}](${web(from)})`;
  return { text, problems: [...new Set(problems)] };
}
