import { ChangeSet, Text as CMText } from "@codemirror/state";
import { edits } from "./edits";
import { DATE, dayOf } from "./today";

const EMPTY = new RegExp(`^(${DATE})\\n\\s*(?=${DATE}\\n)()`, "gm");
// 行首的 ### 是使用者自己的標題，不是黏住的日期
const GLUED = new RegExp(`([^\\n#]#*)(${DATE})(?=\\n|$)`, "g");

/** 同一天的日期只留第一個 */
const once = (text: string) => {
  let last: string | null = null;
  let gap = false;
  // 空著的日期，別處還有同一天的就不留
  const spare = (_: string, mark: string, rest: string, at: number, all: string) => {
    const same = (l: string) => dayOf(l) === dayOf(mark);
    return all.slice(0, at).includes(mark) || all.slice(0, at).split("\n").some(same) || all.slice(at + mark.length).split("\n").slice(0, -1).some(same) ? rest : `${mark}\n\n${rest}`;
  };
  return text
    .replace(EMPTY, spare)
    // 日期自己一行，不會接在別的字後面
    .replace(GLUED, "$1\n\n$2")
    .split("\n")
    .filter((l) => {
      // 拿掉的日期，後面的空行也一起
      const day = dayOf(l);
      if (!day) return (gap &&= !l.trim()), !gap;
      gap = day === last;
      last = day;
      return !gap;
    })
    .join("\n");
};

/** 只去掉最後的空行；正在打的字後面那個空格要留著 */
const cut = (s: string) => s.replace(/\n\s*$/, "");

/** 接在後面，自成一段 */
export const after = (text: string, more: string) => once(more.trim() ? `${cut(text)}\n\n${more.trim()}` : text);

/**
 * 從同一份 base 各自改過的兩份，合成一份：兩邊寫的都在。
 * 別處另起一段的，接在這裡寫的後面；只是把同一句寫完的，就還是同一句。
 */
export function weave(base: string, mine: string, theirs: string): string {
  return single(join(base, mine, theirs), mine, theirs);
}

/** 兩邊都已經有的同一段，不會因為合併變成兩份 */
function single(text: string, mine: string, theirs: string) {
  const count = (t: string) => {
    const n = new Map<string, number>();
    for (const p of t.split(/\n{2,}/)) n.set(p.trim(), (n.get(p.trim()) ?? 0) + 1);
    return n;
  };
  const [a, b, now] = [count(mine), count(theirs), count(text)];
  if (![...now].some(([p, n]) => p && n > Math.max(1, a.get(p) ?? 0, b.get(p) ?? 0))) return text;
  const seen = new Map<string, number>();
  // 連同前面的空行一起拿掉多出來的
  return text
    .split(/(\n{2,})/)
    .reduce((out, p, i, all) => {
      if (i % 2) return out;
      const key = p.trim();
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      const extra = key && n > Math.max(1, a.get(key) ?? 0, b.get(key) ?? 0);
      return extra ? out : out + (i ? all[i - 1] : "") + p;
    }, "");
}

function join(base: string, mine: string, theirs: string): string {
  if (theirs === base || theirs === mine) return mine;
  if (mine.trimEnd() === base.trimEnd()) {
    // 正在打的那個空格留著，下一個字才不會跑到別處
    const [kept, space] = [mine.trimEnd(), /[ \t]*$/.exec(cut(mine))![0]];
    return once(space && theirs.startsWith(kept) && !/^[ \t]/.test(theirs.slice(kept.length)) ? kept + space + theirs.slice(kept.length) : theirs);
  }
  const [b, m, t] = [base.trimEnd(), cut(mine), theirs.trimEnd()];
  const list = edits(b, t);
  const last = list.at(-1);
  const tail = last?.from === b.length && last.insert.startsWith("\n") ? list.pop()!.insert : "";
  const theirSet = ChangeSet.of(list, b.length);
  // 別處整段拿掉的地方（例如清空），這裡新寫的自成一段，不會黏在一起
  const lost = list.filter((e) => b.slice(e.from, e.to).includes("\n"));
  let apart = false;
  const mineList = edits(b, m).map((e) => {
    if (!e.insert.trim() || !lost.some((d) => d.from <= e.from && e.from <= d.to)) return e;
    apart = true;
    return { ...e, insert: `\n\n${e.insert.trim()}\n\n` };
  });
  const mySet = ChangeSet.of(mineList, b.length);
  const all = theirSet.map(mySet, true).apply(mySet.apply(CMText.of(b.split("\n")))).toString();
  if (apart) return after(all.replace(/\n{3,}/g, "\n\n").trimEnd(), tail);
  return tail ? after(all, tail) : once(all + mine.slice(m.length));
}
