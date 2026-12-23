import type { Comparison } from "./api";
import { plainText } from "./render";

/** 把另一份文件裡正文還沒有的段落接在後面。標題跟著內容走：整節都已經有了就不留空標題。 */
export function append(text: string, { right }: Comparison): string {
  const fresh = right.filter((r, j) => {
    if (r.same) return false;
    if (r.level === null) return true;
    let end = right.findIndex((x, k) => k > j && x.level !== null && x.level <= r.level!);
    if (end < 0) end = right.length;
    const body = right.slice(j + 1, end).filter((x) => x.level === null);
    return !body.length || body.some((x) => !x.same);
  });
  if (!fresh.length) return text;
  return [...(text.trim() ? [text.trimEnd()] : []), ...fresh.map((r) => r.text)].join("\n\n") + "\n";
}

/** 用內容而不是檔名辨認一份文件：取它獨有的那句話，從和別份不同的地方開始 */
export function telling(texts: string[], n: number): string {
  const lines = (s: string) => s.split(/\n\s*\n/).map((x) => plainText(x).replace(/\s+/g, " ")).filter(Boolean);
  const others = texts.flatMap((t, i) => (i === n ? [] : lines(t)));
  const known = new Set(others);
  const own = lines(texts[n]);
  const fresh = own.filter((s) => !known.has(s));
  const line = fresh.find((s) => s.length >= 12) ?? fresh[0] ?? own[0] ?? "";
  let shared = 0;
  for (const o of others) {
    let k = 0;
    while (k < line.length && line[k] === o[k]) k++;
    if (k < line.length) shared = Math.max(shared, k);
  }
  return shared > 4 ? `…${line.slice(shared - 2)}` : line;
}

/** 中文逐字、英文逐詞比對，標出兩邊各自獨有的部分；過長時不標 */
export function marks(a: string, b: string): [string, boolean][][] {
  const [x, y] = [a, b].map((s) => s.match(/[\p{Script=Latin}\d]+|\s+|./gsu) ?? []);
  const flags = [x.map(() => false), y.map(() => false)];
  if (x.length * y.length <= 4e6) {
    const w = y.length + 1;
    const t = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) i++, j++;
      else if (j >= y.length || (i < x.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) flags[0][i++] = true;
      else flags[1][j++] = true;
    }
  }
  return [x, y].map((tokens, side) => {
    const out: [string, boolean][] = [];
    tokens.forEach((c, i) => {
      const last = out.at(-1);
      if (last && last[1] === flags[side][i]) last[0] += c;
      else out.push([c, flags[side][i]]);
    });
    return out;
  });
}
