/**
 * 文字的顏色與字號。main.md 只有純 Markdown，所以存在 slides.json 的 style 裡：
 * kinds 是同一類文字共用的樣子，marks 是個別的字，靠文字本身與前後文找回位置。
 */
export type Look = { color?: string; size?: number };
export type Kind = "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "a";
export type Span = Look & { from: number; to: number };
export type Mark = Look & { text: string; before: string; after: string; nth: number };
export type Style = { kinds: Partial<Record<Kind, Look>>; marks: Mark[] };

export const PLAIN: Style = { kinds: {}, marks: [] };
/** 預設字號，單位 pt；畫面、PDF、Word 共用 */
export const SIZE: Record<Exclude<Kind, "a">, number> = { h1: 16, h2: 13.5, h3: 12, h4: 11, h5: 11, h6: 11, p: 11 };
const KINDS = [...Object.keys(SIZE), "a"] as Kind[];
const CONTEXT = 20;

export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[\da-f]{6}$/i.test(v);

/** 檔案可能被別的工具改過：值會進入樣式表，只收合法的 */
export function readLook(v: unknown): Look | null {
  const { color, size } = (v ?? {}) as Record<string, unknown>;
  const out: Look = {};
  if (isColor(color)) out.color = color;
  if (typeof size === "number" && size >= 6 && size <= 96) out.size = size;
  return out.color || out.size ? out : null;
}
export function readStyle(v: unknown): Style {
  const raw = (v ?? {}) as { kinds?: Record<string, unknown>; marks?: unknown };
  const kinds: Style["kinds"] = {};
  for (const k of KINDS) {
    const l = readLook(raw.kinds?.[k]);
    if (l) kinds[k] = l;
  }
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  const marks = (Array.isArray(raw.marks) ? raw.marks : []).flatMap((m) => {
    const l = readLook(m);
    const text = str(m?.text);
    return l && text ? [{ ...l, text, before: str(m.before), after: str(m.after), nth: Number(m.nth) || 0 }] : [];
  });
  return { kinds, marks };
}

// ── 位置 ─────────────────────────────────────────────────

const PREFIX = /^\s*(?:(?:>|[-*+]|\d+[.)]|#{1,6})\s+)*(?:\[[ xX]\]\s+)?/;

/** 選取範圍逐行收窄到文字本身：不含行首標記、強調符號與網址，段落結構因此不受影響 */
export function textRanges(text: string, from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  for (let start = text.lastIndexOf("\n", from - 1) + 1; start <= to && start <= text.length; ) {
    const end = text.indexOf("\n", start) < 0 ? text.length : text.indexOf("\n", start);
    const line = text.slice(start, end);
    if (!/^\s*(`{3,}|~{3,})/.test(line) && !/^[\s|:-]*$/.test(line)) {
      let a = Math.max(from - start, PREFIX.exec(line)![0].length);
      let b = Math.min(to - start, line.length);
      for (const m of line.matchAll(/(!?)\[([^\]]*)\]\([^)]*\)/g)) {
        const [head, tail] = [m.index, m.index + m[0].length];
        const label = m[1] ? head : head + 1 + m[2].length;
        if (a > label && a < tail) a = tail;
        if (b > label && b < tail) b = label;
        // 只選到連結的文字時，不要讓起點落在方括號外
        if (!m[1] && a === head && b <= label) a = head + 1;
      }
      while (a < b && /[\s*_~`|]/.test(line[a])) a++;
      while (a < b && /[\s*_~`|]/.test(line[b - 1])) b--;
      if (a < b && !/^!\[[^\]]*\]\([^)]*\)$/.test(line.slice(a, b))) out.push([start + a, start + b]);
    }
    start = end + 1;
  }
  return out;
}

/** 替一段文字換樣子；patch 的 undefined 代表取消那一項 */
export function spread(list: Span[], [from, to]: [number, number], patch: Look): Span[] {
  const out: Span[] = [];
  const add = (s: Span) => {
    const l: Span = { from: s.from, to: s.to };
    if (s.color) l.color = s.color;
    if (s.size) l.size = s.size;
    if (l.from < l.to && (l.color || l.size)) out.push(l);
  };
  let at = from;
  for (const s of list) {
    if (s.to <= from || s.from >= to) {
      add(s);
      continue;
    }
    add({ ...s, to: Math.min(s.to, from) });
    const [a, b] = [Math.max(s.from, from), Math.min(s.to, to)];
    add({ from: at, to: a, ...patch });
    add({ ...s, ...patch, from: a, to: b });
    at = b;
    add({ ...s, from: Math.max(s.from, to) });
  }
  add({ from: at, to, ...patch });
  out.sort((a, b) => a.from - b.from);
  // 緊鄰且一樣的合成一段
  return out.reduce<Span[]>((r, s) => {
    const p = r.at(-1);
    if (p && p.to === s.from && p.color === s.color && p.size === s.size) p.to = s.to;
    else r.push(s);
    return r;
  }, []);
}

function* occurrences(text: string, part: string) {
  for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + 1)) yield i;
}

export function toMarks(text: string, spans: Span[]): Mark[] {
  return spans.map(({ from, to, ...l }) => {
    const start = text.lastIndexOf("\n", from - 1) + 1;
    const end = text.indexOf("\n", to) < 0 ? text.length : text.indexOf("\n", to);
    const content = Math.min(from, start + PREFIX.exec(text.slice(start, end))![0].length);
    const part = text.slice(from, to);
    const before = text.slice(Math.max(content, from - CONTEXT), from);
    const after = text.slice(to, Math.min(end, to + CONTEXT));
    let nth = 0;
    for (const i of occurrences(text, before + part + after)) {
      if (i + before.length >= from) break;
      nth++;
    }
    return { ...l, text: part, before, after, nth };
  });
}

/** 找回每個標記的位置。前後文改過時取最像的一處；真的不在了就留在 lost，日後還原舊版本時仍找得回 */
export function toSpans(text: string, marks: Mark[]): { spans: Span[]; lost: Mark[] } {
  const lost: Mark[] = [];
  let spans: Span[] = [];
  for (const m of marks) {
    let best = -1;
    let top = -1;
    let ties = 0;
    for (const i of occurrences(text, m.text)) {
      let score = 0;
      while (score < m.before.length && text[i - 1 - score] === m.before.at(-1 - score)) score++;
      const tail = i + m.text.length;
      let k = 0;
      while (k < m.after.length && text[tail + k] === m.after[k]) k++;
      score += k;
      if (score > top) [top, best, ties] = [score, i, 0];
      else if (score === top && ++ties <= m.nth) best = i;
    }
    // 太短的字沒有任何前後文佐證時，寧可不上色
    if (best < 0 || (top === 0 && m.text.length < 4 && m.before + m.after !== "")) lost.push(m);
    else spans = spread(spans, [best, best + m.text.length], { ...(m.color && { color: m.color }), ...(m.size && { size: m.size }) });
  }
  return { spans, lost };
}

/** 投影片上的文字：前後文完全相符才上色，不猜 */
function exactSpans(text: string, marks: Mark[]): Span[] {
  let out: Span[] = [];
  for (const m of marks) {
    if (!m.color) continue;
    const at = text.indexOf(m.before + m.text + m.after);
    if (at >= 0) out = spread(out, [at + m.before.length, at + m.before.length + m.text.length], { color: m.color });
  }
  return out;
}

// ── 渲染 ─────────────────────────────────────────────────

/*
 * 把顏色帶過 Markdown 解析：在字的前後插入 Unicode 非字元（正常文字裡不會出現），
 * 解析器當成普通字元原樣送出，輸出時再換成樣式。crates/core/src/docx.rs 用同一套記號。
 * U+FDD0 ＋ 十六進位序號（U+FDD1 起）＋ U+FDE1 開始，U+FDE2 結束。
 */
const [OPEN, SET, END] = ["\uFDD0", "\uFDE1", "\uFDE2"];
const CODE = /\uFDD0([\uFDD1-\uFDE0]+)\uFDE1|\uFDE2/g;

export function ink(text: string, spans: Span[]): string {
  let out = "";
  let at = 0;
  spans.forEach((s, i) => {
    const n = [...i.toString(16)].map((d) => String.fromCharCode(0xfdd1 + parseInt(d, 16))).join("");
    out += text.slice(at, s.from) + OPEN + n + SET + text.slice(s.from, s.to) + END;
    at = s.to;
  });
  return out + text.slice(at);
}

/** 把記號換成樣式。逐段文字各自包裹，跨越粗體、連結的範圍也不會產生交錯的標籤 */
export function paint(html: string, looks: Look[]): string {
  if (!looks.length) return html;
  let now: Look | undefined;
  const read = (_: string, n?: string) => {
    now = n ? looks[parseInt([...n].map((c) => (c.charCodeAt(0) - 0xfdd1).toString(16)).join(""), 16)] : undefined;
    return "";
  };
  return html.replace(/<[^>]*>|\uFDD0[\uFDD1-\uFDE0]+\uFDE1|\uFDE2|[^<\uFDD0\uFDE2]+/g, (part) => {
    // 網址裡也可能夾著記號（裸網址會把後面的字吞進去），那只是雜質，不算數
    if (part[0] === "<") return part.replace(CODE, "");
    if (part[0] === OPEN || part[0] === END) return part.replace(CODE, read);
    return now ? `<span style="${inline(now)}">${part}</span>` : part;
  });
}

const inline = (l: Look) => [l.color && `color:${l.color}`, l.size && `font-size:calc(var(--pt)*${l.size})`].filter(Boolean).join(";");

/** 投影片用：為標題或內容插入記號，looks 逐次累加 */
export function dyer(marks: Mark[]) {
  const looks: Look[] = [];
  return {
    looks,
    dye(text: string) {
      const spans = exactSpans(text, marks);
      if (!spans.length) return text;
      // 序號接續前一次的，因此補上空位
      const all = [...looks.map(() => ({ from: 0, to: 0 })), ...spans];
      const out = ink(text, all).slice(ink("", all.slice(0, looks.length)).length);
      looks.push(...spans);
      return out;
    },
  };
}

/** 同類文字的樣子，匯出網頁與 PDF 用 */
export function kindsCss({ kinds }: Style): string {
  return KINDS.flatMap((k) => {
    const l = kinds[k];
    if (!l) return [];
    if (k === "p")
      return [
        l.size ? `body.doc{--p:${l.size}}` : "",
        l.color ? `.doc main{color:${l.color}}` : "",
      ];
    return [`.doc main ${k}{${inline(l)}}`];
  }).join("\n");
}
