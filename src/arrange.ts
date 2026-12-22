import type { Comparison, Passage } from "./api";

/** 用戶的取捨。以段落內容為鍵，因此另一邊的內容變了仍然有效。 */
export type Choice = { drop: string[]; take: Record<string, boolean> };
export const NO_CHOICE: Choice = { drop: [], take: {} };

/** all：右邊獨有與改寫過的預設遷入（匯入用）；inline：遷入到對應位置，否則接在文末 */
export type Mode = { all: boolean; inline: boolean };

export type Item = { side: "left" | "right"; index: number };
export type Arranged = {
  leftKeys: string[];
  rightKeys: string[];
  dropped: boolean[];
  taken: boolean[];
  /** 套用後的正文順序；被刪除的左邊段落也在其中 */
  items: Item[];
};

function keysOf(list: Passage[]) {
  const seen = new Map<string, number>();
  return list.map(({ text }) => {
    const n = seen.get(text) ?? 0;
    seen.set(text, n + 1);
    return `${n}:${text}`;
  });
}

export function arrange({ left, right }: Comparison, choice: Choice, { all, inline }: Mode): Arranged {
  const [leftKeys, rightKeys] = [keysOf(left), keysOf(right)];
  const drop = new Set(choice.drop);
  const dropped = leftKeys.map((k) => drop.has(k));
  const taken = right.map((r, j) => !r.same && (choice.take[rightKeys[j]] ?? (all && r.level === null)));
  // 標題跟著內容走：整節都是新的才帶上；併進既有章節時不另立標題
  if (all)
    right.forEach((r, j) => {
      if (r.level === null || r.same || rightKeys[j] in choice.take) return;
      let end = right.findIndex((x, k) => k > j && x.level !== null && x.level <= r.level!);
      if (end < 0) end = right.length;
      const body = right.slice(j + 1, end).map((x, k) => ({ ...x, taken: taken[j + 1 + k] })).filter((x) => x.level === null);
      taken[j] = !body.length || (body.some((x) => x.taken) && !(inline && body.some((x) => x.link !== null)));
    });

  const last = left.length - 1;
  const slots: number[][] = Array.from({ length: left.length + 1 }, () => []);
  const appended: number[] = [];
  const firstLink = right.find((r) => r.link !== null)?.link;
  let at = firstLink == null ? last : firstLink - 1;
  right.forEach((r, j) => {
    if (r.link !== null) at = r.link;
    // 取代左邊那段時一定放在原位
    const inPlace = inline || (r.link !== null && dropped[r.link]);
    if (taken[j]) (inPlace ? slots[at + 1] : appended).push(j);
  });
  const items: Item[] = [];
  [...slots, appended].forEach((js, i) => {
    if (i && i <= left.length) items.push({ side: "left", index: i - 1 });
    js.forEach((index) => items.push({ side: "right", index }));
  });
  return { leftKeys, rightKeys, dropped, taken, items };
}

/** 依安排產生新的正文。沒被動到的部分逐字元保留。 */
export function compose(text: string, { left, right }: Comparison, { items, dropped, taken }: Arranged): string {
  if (!dropped.some(Boolean) && !taken.some(Boolean)) return text;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text ? text.split("\n") : [];
  const blank = (s: string | undefined) => s !== undefined && !s.trim();
  const cr = eol.slice(0, -1);
  const out: string[] = [];
  const paragraph = (source: string) => {
    if (out.length && !blank(out.at(-1))) out.push(cr);
    out.push(...source.split(/\r?\n/).map((s) => s + cr), cr);
  };
  let line = 0;
  /** 照抄原文到第 n 行（不含） */
  const copy = (n: number) => {
    for (; line < n; line++) {
      const s = lines[line];
      // 刪除或插入後只留一個空行
      if (blank(s) && edited && (!out.length || blank(out.at(-1)))) continue;
      edited = blank(s) && edited;
      out.push(s);
    }
  };
  let edited = false;
  for (const { side, index } of items) {
    if (side === "right") {
      paragraph(right[index].text);
      edited = true;
      continue;
    }
    const { start, end } = left[index];
    copy(start - 1);
    if (dropped[index]) {
      line = end;
      edited = true;
    } else copy(end);
  }
  copy(lines.length);
  while (out.length && blank(out.at(-1))) out.pop();
  return out.length ? out.join("\n").replace(/\r$/, "") + eol : "";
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
