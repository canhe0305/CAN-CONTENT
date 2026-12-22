import { useEffect, useMemo, useState } from "react";
import { api, type Row } from "./api";
import { plainText, renderMarkdown, type Asset } from "./render";

const LIMIT = 4e6;
/** 中文逐字、英文逐詞比對，標出兩邊各自獨有的部分；過長時不標 */
export function marks(a: string, b: string): [string, boolean][][] {
  const [x, y] = [a, b].map((s) => s.match(/[\p{Script=Latin}\d]+|\s+|./gsu) ?? []);
  const flags = [x.map(() => false), y.map(() => false)];
  if (x.length * y.length <= LIMIT) {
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

/** 有字就顯示去掉標記的文字；改動只在標記本身時才顯示原文 */
const readable = (text: string, other?: string, plainAlready = false) => {
  if (plainAlready) return text;
  const plain = plainText(text);
  return !plain || (other !== undefined && plain === plainText(other)) ? text : plain;
};

/** 對照裡的一段。side 決定改動用哪種顏色標示。 */
type PassageProps = { text: string; other?: string; side: "left" | "right"; asset: Asset; plain?: boolean };
export function Passage({ text, other, side, asset, plain }: PassageProps) {
  const picture = /^!\[[^\]]*\]\([^)]*\)$/.test(text);
  const parts = useMemo<[string, boolean][]>(() => {
    if (other === undefined || other === text) return [[readable(text, undefined, plain), false]];
    const [l, r] = side === "left" ? [text, other] : [other, text];
    return marks(readable(l, r, plain), readable(r, l, plain))[side === "left" ? 0 : 1];
  }, [text, other, side, plain]);
  if (picture) return <div className="passage" dangerouslySetInnerHTML={{ __html: renderMarkdown(text, asset) }} />;
  return (
    <div className="passage" data-heading={/^#{1,6}\s/.test(text) || undefined}>
      {parts.map(([s, mark], i) => (mark ? <mark key={i}>{s}</mark> : s))}
    </div>
  );
}

/** 左右逐段對照；連續相同的段落先收起來 */
export function Rows({ rows, asset, unit = "段" }: { rows: Row[]; asset: Asset; unit?: string }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  useEffect(() => setOpen(new Set()), [rows]);
  const groups = useMemo(() => {
    const out: { at: number; quiet: boolean; rows: Row[] }[] = [];
    rows.forEach((r, at) => {
      const quiet = r.same && !r.moved;
      if (out.length && out.at(-1)!.quiet === quiet) out.at(-1)!.rows.push(r);
      else out.push({ at, quiet, rows: [r] });
    });
    return out;
  }, [rows]);
  return (
    <div className="rows">
      {groups.map((g) =>
        g.quiet && g.rows.length > 2 && !open.has(g.at) ? (
          <button key={g.at} className="fold" onClick={() => setOpen(new Set(open).add(g.at))}>
            {g.rows.length} {unit}相同，點擊展開
          </button>
        ) : (
          g.rows.map((r, i) => (
            <div key={g.at + i} className="pair" data-same={r.same || undefined}>
              {(["left", "right"] as const).map((side) => {
                const [mine, other] = side === "left" ? [r.left, r.right] : [r.right, r.left];
                return (
                  <div key={side} className={side} data-alone={(mine && !other) || undefined}>
                    {mine && <Passage text={mine.text} other={other?.text} side={side} asset={asset} plain={r.plain} />}
                    {mine && r.moved && <small>位置不同</small>}
                  </div>
                );
              })}
            </div>
          ))
        ),
      )}
    </div>
  );
}

type TextsProps = { left: string; right: string; names: [string, string]; asset: Asset; fail: (e: unknown) => void };

/** 直接給兩段 Markdown 的對照 */
export function CompareTexts({ left, right, names, asset, fail }: TextsProps) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let live = true;
    api.compare(left, right).then((r) => live && setRows(r), fail);
    return () => void (live = false);
  }, [left, right]);
  return (
    <div className="compare">
      <Names names={names} />
      <Rows rows={rows} asset={asset} />
    </div>
  );
}

export const Names = ({ names }: { names: [string, string] }) => (
  <div className="pair names">
    <div>{names[0]}</div>
    <div>{names[1]}</div>
  </div>
);
