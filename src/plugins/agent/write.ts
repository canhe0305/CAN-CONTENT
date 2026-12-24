import { api } from "../../shared/api";
import type { Aim } from "../../editor/aim";
import type { Summoned } from "../plugin";
import { linkOf } from "./tidyImport";
import { say } from "./words";

/** 前後文給它看多少字；太多小模型會忘，也比較貴 */
const [ABOVE, BELOW] = [4000, 1500];
const PICTURE = /!\[[^\]]*\]\([^)]*\)/g;

/** 只看數值：「684,791」和「684791」是同一個；清單的編號不算 */
export function numbers(text: string) {
  const plain = text.replace(PICTURE, "").replace(/\]\([^)]*\)/g, "]").replace(/^\s*\d+[.)]\s/gm, "");
  return [...plain.matchAll(/\d[\d,]*(?:\.\d+)?%?/g)].map((m) => m[0].replace(/,/g, "").replace(/^0+(?=\d)/, ""));
}
/** a 裡有而 b 裡沒有的；出現兩次就要有兩次 */
function without(a: string[], b: string[]) {
  const left = [...b];
  return a.filter((x) => {
    const at = left.indexOf(x);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}
const listed = (all: string[]) => [...new Set(all)].slice(0, 6).join(say.comma) + (new Set(all).size > 6 ? "…" : "");

/** 有的模型還是會包一層程式碼框 */
export function bare(reply: string, was: string) {
  const text = reply.trim();
  const m = /^```[\w-]*\n([\s\S]*?)\n?```$/.exec(text);
  return m && !was.trimStart().startsWith("```") ? m[1].trim() : text;
}

/** 圖片不能因為改字就不見：少了的放回最後面 */
export function keepPictures(was: string, now: string) {
  const lost = without(was.match(PICTURE) ?? [], now.match(PICTURE) ?? []);
  return lost.length ? [now, ...lost].join("\n\n") : now;
}

const around = (text: string, { from, to }: Aim) => {
  const above = text.slice(0, from);
  const below = text.slice(to);
  // 從段落的開頭給起
  const cut = above.length > ABOVE ? above.indexOf("\n\n", above.length - ABOVE) : 0;
  return {
    title: /^\s*# (.*)/.exec(text)?.[1] ?? "",
    outline: (text.match(/^#{2,4} .*/gm) ?? []).slice(0, 80).join("\n"),
    above: above.slice(cut < 0 ? above.length - ABOVE : cut),
    below: below.slice(0, BELOW),
  };
};

/** 前一次還沒寫完就又叫它：前一次停下 */
let stop = () => {};

/** 按 Esc 就停 */
function escapes(f: () => void) {
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    f();
  };
  addEventListener("keydown", key, true);
  return () => removeEventListener("keydown", key, true);
}

type Job = Pick<Summoned, "editor" | "replacing" | "notify">;

export type Turn = { how: string; reply: string };
/** null：還看不出來是回答還是改法 */
export type Reply = { kind: "answer" | "change" | null; text: string };

/** 第一行說這是回答還是改法。沒說就當成回答：猜錯了正文也不會動 */
export function told(got: string, end = false): Reply {
  const text = got.trimStart();
  const m = /^[*`[]*(?:(ANSWER|CHANGE)\b|(Answer|Change)(?=[*`\]]*[ \t]*[:\uFF1A]?[ \t]*(?:\n|$)))[*`\]]*[ \t]*[:\uFF1A-]?[ \t]*\n*/.exec(text);
  if (m) return { kind: (m[1] ?? m[2]).toUpperCase() === "CHANGE" ? "change" : "answer", text: text.slice(m[0].length) };
  if (!end && ["ANSWER", "CHANGE"].some((w) => w.startsWith(text.replace(/^[*`[]+/, "").toUpperCase()))) return { kind: null, text: "" };
  return { kind: "answer", text };
}

/** 給人看的字，不帶記號 */
export const plain = (md: string) =>
  md
    .replace(/^[ \t]*\|?[ \t:|-]*-{3}[ \t:|-]*\|?[ \t]*$\n?/gm, "")
    .replace(/^\|[ \t]*|[ \t]*\|[ \t]*$/gm, "")
    .replace(/[ \t]*(?<!\\)\|[ \t]*/g, "　")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6} /gm, "")
    .replace(/^([ \t]*)[*+-] /gm, "$1• ")
    .replace(/\*\*|__|~~/g, "");

/** 答應之前就該知道的：數字、連結有變 */
export function notesOn(was: string, after: string) {
  const [old, now] = [numbers(was), numbers(after)];
  const [lost, fresh] = [without(old, now), without(now, old)];
  const links = (was.match(/\]\(/g)?.length ?? 0) - (after.match(/\]\(/g)?.length ?? 0);
  return [lost.length && say.lostNumbers(listed(lost)), fresh.length && say.newNumbers(listed(fresh)), links > 0 && say.lostLinks(links)].filter(Boolean).join(" · ");
}

let turn = 0;
/** 不用再說了 */
export const hush = () => (turn++, void api.agentStop().catch(() => {}));

/** 問它，或請它改這一段。只拿回它說的，正文不動。open：先聽它說是回答還是改法。沒有寫完會丟出錯；停了或又問了別的就是 null */
export async function talk(editor: Summoned["editor"], at: Aim, how: string, open: boolean, earlier: Turn[], each: (r: Reply) => void): Promise<Reply | null> {
  const link = linkOf();
  if (!link.model) throw say.noModelYet;
  stop();
  const mine = ++turn;
  const was = editor.slice(at);
  let got = "";
  let ended = false;
  const read = (end = false): Reply => (open ? told(got, end) : { kind: "change", text: got });
  let all: string;
  try {
    all = await api.agentWrite(link, { open, earlier, text: was, how, ...around(editor.text(), at) }, (s) => {
      if (mine === turn && !ended) (got += s), each(read());
    });
  } catch (e) {
    if (mine === turn) throw e;
    return null;
  } finally {
    ended = true;
  }
  if (mine !== turn) return null;
  got = all;
  const r = read(true);
  return r.kind === "change" ? { ...r, text: keepPictures(was, bare(r.text, was)) } : { ...r, text: r.text.trim() };
}

/** 使用者答應了，才把這一段換掉。換之前先留底；那一段在這之間動過就不換。回傳換了沒有 */
export async function put(was: string, after: string, { editor, replacing, notify }: Job): Promise<boolean> {
  const at = editor.askedAt();
  if (!at || editor.slice(at) !== was) return notify(say.touched), false;
  const tidy = editor.tidy();
  try {
    await replacing();
  } catch (e) {
    return tidy.end(), notify(String(e), undefined, true), false;
  }
  if (!tidy.working) return false;
  await tidy.apply({ at: at.from, before: was, after });
  await tidy.finish();
  if (!tidy.count) return notify(say.touched), false;
  const now = editor.askedAt();
  editor.asked(null);
  editor.putCaret(now?.to ?? at.from + after.length);
  notify(say.changed, () => (tidy.undo(), notify("")));
  return true;
}

/** 使用者自己打的字，可能只是在問：是回答就交給那一格，正文不動 */
type Asked = { earlier: Turn[]; answer: (text: string) => void; writing: () => void; done: (why: string) => void };

/** 在這裡寫。字一邊來一邊長出來；你在那裡動筆，或按 Esc，它就停，寫了的留著 */
export async function compose(at: number, how: string, { editor, notify }: Pick<Job, "editor" | "notify">, asked?: Asked) {
  const link = linkOf();
  if (!link.model) return asked ? asked.done(say.noModelYet) : notify(say.noModelYet);
  stop();
  turn++;
  const text = editor.text();
  const tidy = editor.tidy();
  const caret = editor.caret();
  // 前後都要隔一個空行，才是自己的一段
  const [up, down] = [text.slice(0, at), text.slice(at)];
  const lead = !up.trim() || /\n[ \t]*\n[ \t]*$/.test(up) ? "" : /\n[ \t]*$/.test(up) ? "\n" : "\n\n";
  const tail = !down.trim() || /^[ \t]*\n[ \t]*\n/.test(down) ? "" : /^[ \t]*\n/.test(down) ? "\n" : "\n\n";
  let got = "";
  let put = "";
  let kind = null as Reply["kind"];
  let live = true;
  let last = Promise.resolve();
  let waiting = false;
  const over = () => {
    if (!live) return;
    live = false;
    free();
    void api.agentStop().catch(() => {});
  };
  const free = escapes(over);
  stop = over;
  /** 把來了的字放進去；結尾的空白等後面有字才放 */
  const pour = async (end = false) => {
    const r: Reply = asked ? told(got, end) : { kind: "change", text: got };
    kind = r.kind;
    if (kind === "answer") return asked!.answer(r.text.trim());
    if (!kind) return;
    const now = end ? bare(r.text, "") : /^\s*`{1,3}/.test(r.text) ? "" : r.text.trim();
    if (!now.startsWith(put) || now.length === put.length) return;
    if (!put && asked) asked.writing(), notify(say.writing, cancel, true);
    const count = tidy.count;
    await tidy.apply({ at, before: "", after: (put ? "" : lead) + now.slice(put.length) });
    if (tidy.count === count) return over();
    put = now;
  };
  const cancel = () => (over(), tidy.undo(), notify(""));
  if (!asked) notify(say.writing, cancel, true);
  let why = "";
  let all: string | null = null;
  try {
    all = await api.agentWrite(link, { open: !!asked, earlier: asked?.earlier ?? [], text: "", how, ...around(text, { from: at, to: at }) }, (s) => {
      if (!live || all !== null) return;
      if (!tidy.working) return over();
      got += s;
      if (waiting) return;
      waiting = true;
      last = last.then(() => new Promise((r) => setTimeout(r, 50))).then(() => ((waiting = false), live ? pour() : undefined));
    });
  } catch (e) {
    why = String(e);
  }
  await last;
  if (all !== null) got = all;
  const mine = tidy.working;
  if (live) await pour(true);
  over();
  if (!mine || !tidy.working) return;
  // 是回答，或什麼都沒來：由那一格說
  if (asked && !put) return tidy.end(), asked.done(why || (kind === "answer" ? "" : say.nothing));
  if (put && tail) await tidy.apply({ at, before: "", after: tail });
  await tidy.finish();
  if (!put) return notify(why ? say.stoppedBecause(why) : say.nothing, undefined, !!why);
  // 還停在原來的地方，就到寫好的後面接著寫
  if (caret !== null && editor.caret() === caret) editor.putCaret(at + lead.length + put.length);
  const known = new Set([...numbers(text), ...numbers(how)]);
  const strange = numbers(put).filter((n) => n.length > 1 && !known.has(n));
  const notes = [why && say.stoppedBecause(why), strange.length && say.unknownNumbers(listed(strange))].filter(Boolean);
  notify(notes.length ? notes.join(" · ") : say.wrote, () => (tidy.undo(), notify("")), notes.length > 0);
}
