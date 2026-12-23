export type Edit = { from: number; to: number; insert: string };

/** 只有真正不同的地方。兩邊都只出現一次的行當作定點，定點之間各改各的，沒改的段落與游標都不動 */
export function edits(now: string, next: string): Edit[] {
  const [a, b] = [now.split("\n"), next.split("\n")];
  const once = (lines: string[]) => {
    const at = new Map<string, number>();
    lines.forEach((l, i) => at.set(l, at.has(l) ? -1 : i));
    return at;
  };
  const [inA, inB] = [once(a), once(b)];
  const pairs = a.flatMap((l, i): [number, number][] => (l && inA.get(l) === i && (inB.get(l) ?? -1) >= 0 ? [[i, inB.get(l)!]] : []));
  // 順序沒亂的最長一串
  const tails: number[] = [];
  const before: number[] = [];
  pairs.forEach(([, j], k) => {
    let [lo, hi] = [0, tails.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    before[k] = lo ? tails[lo - 1] : -1;
    tails[lo] = k;
  });
  const fixed: [number, number][] = [];
  for (let k = tails.at(-1) ?? -1; k >= 0; k = before[k]) fixed.unshift(pairs[k]);

  // 兩邊都補一個換行，每一行才都一樣長
  const [na, nb] = [`${now}\n`, `${next}\n`];
  const starts = (lines: string[]) => {
    let at = 0;
    return [0, ...lines.map((l) => (at += l.length + 1))];
  };
  const [sa, sb] = [starts(a), starts(b)];
  const out: Edit[] = [];
  /** 一段之內去掉相同的頭尾 */
  const add = (from: number, to: number, start: number, end: number) => {
    const max = Math.min(to - from, end - start);
    let h = 0;
    while (h < max && na[from + h] === nb[start + h]) h++;
    let t = 0;
    while (t < max - h && na[to - 1 - t] === nb[end - 1 - t]) t++;
    const e = { from: from + h, to: to - t, insert: nb.slice(start + h, end - t) };
    if (e.from === e.to && !e.insert) return;
    // 碰到補的那個換行：改成連前一個換行一起算，結果一樣
    out.push(e.to > now.length ? { from: e.from - 1, to: e.to - 1, insert: e.insert && `\n${e.insert.slice(0, -1)}` } : e);
  };
  let [x, y] = [0, 0];
  for (const [i, j] of fixed) {
    add(sa[x], sa[i], sb[y], sb[j]);
    [x, y] = [i + 1, j + 1];
  }
  add(sa[x], na.length, sb[y], nb.length);
  return out;
}
