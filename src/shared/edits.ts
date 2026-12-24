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

export type Piece = { kind: "same" | "gone" | "new"; text: string };
/** 給人看的：哪些字去掉、哪些字是新的。中文一個字、英文一個詞；兩處改動之間只剩一兩個字相同就併在一起，不然碎得看不懂。太長就是 null */
export function pieces(was: string, now: string): Piece[] | null {
  const split = (s: string) => s.match(/[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N}\p{M}.,'’%-]*(?<![.,])|\s+|./gsu) ?? [];
  const [a, b] = [split(was), split(now)];
  let [h, t] = [0, 0];
  while (h < Math.min(a.length, b.length) && a[h] === b[h]) h++;
  while (t < Math.min(a.length, b.length) - h && a[a.length - 1 - t] === b[b.length - 1 - t]) t++;
  const [x, y] = [a.slice(h, a.length - t), b.slice(h, b.length - t)];
  if (x.length * y.length > 4_000_000) return null;
  const wide = y.length + 1;
  const long = new Uint16Array((x.length + 1) * wide);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) long[i * wide + j] = x[i] === y[j] ? long[(i + 1) * wide + j + 1] + 1 : Math.max(long[(i + 1) * wide + j], long[i * wide + j + 1]);
  // 一段一段：相同的字，後面跟著去掉的與新的
  const runs: { same: string; gone: string; fresh: string }[] = [{ same: a.slice(0, h).join(""), gone: "", fresh: "" }];
  for (let [i, j] = [0, 0]; i < x.length || j < y.length; ) {
    const last = runs.at(-1)!;
    if (i < x.length && j < y.length && x[i] === y[j]) (last.gone || last.fresh ? runs.push({ same: x[i], gone: "", fresh: "" }) : (last.same += x[i])), i++, j++;
    else if (j >= y.length || (i < x.length && long[(i + 1) * wide + j] >= long[i * wide + j + 1])) last.gone += x[i++];
    else last.fresh += y[j++];
  }
  const joined: typeof runs = [];
  for (const r of runs) {
    const last = joined.at(-1);
    if (last && (last.gone || last.fresh) && (r.gone || r.fresh) && r.same.trim().length < 3 && !r.same.includes("\n")) (last.gone += r.same + r.gone), (last.fresh += r.same + r.fresh);
    else joined.push({ ...r });
  }
  const end = a.slice(a.length - t).join("");
  return [...joined.flatMap((r): Piece[] => [{ kind: "same", text: r.same }, { kind: "gone", text: r.gone }, { kind: "new", text: r.fresh }]), { kind: "same" as const, text: end }].filter((p) => p.text);
}
