/**
 * 中文的粗體、斜體與刪除線。標準 Markdown 靠空格分辨頭尾，中文的字和標點緊緊相連，
 * 「**標題：**內容」「**《書名》**是」就認不出來，符號整個露在外面。這裡補認這一種，其餘照標準。
 */
export type Pair = { from: number; to: number; mark: "**" | "*" | "~~" };

const PAIR = /(?<![*~\\])(\*\*|\*|~~)(?![*~\s])((?:(?!\1)[^\n`])+?)(?<![\s*~\\])\1(?![*~])/g;
const punct = (c: string) => /[\p{P}\p{S}]/u.test(c);
/** 標點貼著符號，另一邊又緊接著字 */
const missed = (inner: string, out: string) => !!out && punct(inner) && !/\s/.test(out) && !punct(out);

/** 一行裡標準認不出來的；from、to 包含符號本身 */
export function loose(line: string): Pair[] {
  if (!/\*|~~/.test(line)) return [];
  return [...line.matchAll(PAIR)].flatMap((m) => {
    const to = m.index + m[0].length;
    const inner = m[2];
    return missed(inner[0], line[m.index - 1] ?? "") || missed(inner.at(-1)!, line[to] ?? "") ? [{ from: m.index, to, mark: m[1] as Pair["mark"] }] : [];
  });
}

/** 給只認標準寫法的地方（Word）：把兩端的標點移到符號外面，畫面上的字與順序不變 */
export function loosen(md: string): string {
  let code = false;
  return md
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) return (code = !code), line;
      if (code) return line;
      for (const { from, to, mark } of loose(line).reverse()) {
        const inner = line.slice(from + mark.length, to - mark.length);
        // 連結與跳脫的符號不能拆開
        const m = /^([\p{P}\p{S}]*)(.*?)([\p{P}\p{S}]*)$/u.exec(inner)!;
        if (!m[2] || /[[\]()<>\\*~`]/.test(m[1] + m[3])) continue;
        line = line.slice(0, from) + m[1] + mark + m[2] + mark + m[3] + line.slice(to);
      }
      return line;
    })
    .join("\n");
}
