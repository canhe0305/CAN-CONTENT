import type { Token, Tokens } from "marked";
import type { Analysis, Block, Comparison, Passage } from "./api";
import { isColor, readLook, readStyle, type Look, type Style } from "./ink";
import { plainText, tokenize } from "./render";
import type { Buffer } from "./session";

export const LAYOUTS = ["cover", "text", "split", "grid", "quote"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const LAYOUT_NAME: Record<Layout, string> = { cover: "封面", text: "文字", split: "圖文", grid: "卡片", quote: "引言" };
export const ALIGN_NAME = { left: "靠左", center: "置中", right: "靠右" } as const;
export const VALIGN_NAME = { top: "靠上", middle: "置中", bottom: "靠下" } as const;
export type Density = "auto" | "L" | "M" | "S";
export type Source = {
  heading_path: string[];
  block_type: Block["block_type"];
  ordinal: number;
  hash: string;
  slice?: { rows?: string; lines?: string };
};
export type Slide = {
  id: string;
  layout: Layout;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  density: Density;
  mode: "pick" | "distill" | "standalone";
  origin: string;
  title: string;
  source?: Source;
  body: string;
  /** 綁定來源的原文：pick 直接以它上屏，兩種模式都用它比對漂移 */
  snapshot: string;
  media?: string | string[];
  notes: string;
  /** 這一頁的文字色與底色 */
  color?: string;
  background?: string;
  /** 個別文字塊的字號與顏色；body 依序對應 pieces() */
  looks?: Looks;
};
export type Looks = { title?: Look; body?: (Look | null)[] };
export type Deck = { style?: unknown; schema_version: 1; title: string; aspect: "16:9"; slides: Slide[] };

const defaults: Omit<Slide, "id"> = {
  layout: "text",
  align: "left",
  valign: "top",
  density: "auto",
  mode: "standalone",
  origin: "manual",
  title: "",
  body: "",
  snapshot: "",
  notes: "",
};

const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, sorted(x)]),
        )
      : v;

const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T) => (all.includes(v as T) ? (v as T) : or);
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** 外部工具寫的清單可能缺欄位或給錯型別：補預設值，未知欄位原樣保留 */
function parse(json: string): Deck {
  const raw = JSON.parse(json);
  const used = new Set<string>();
  const slides = (raw.slides as unknown[])
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object" && !Array.isArray(s))
    .map((s) => {
      let id = text(s.id) || nextId(used);
      if (used.has(id)) id = nextId(used);
      used.add(id);
      const src = s.source as Source | undefined;
      const source =
        src && typeof src === "object"
          ? { ...src, heading_path: Array.isArray(src.heading_path) ? src.heading_path : [], ordinal: Number(src.ordinal) || 0, hash: text(src.hash) }
          : undefined;
      return {
        ...defaults,
        ...s,
        id,
        source,
        layout: oneOf(s.layout, LAYOUTS, "text"),
        align: oneOf(s.align, ["left", "center", "right"], "left"),
        valign: oneOf(s.valign, ["top", "middle", "bottom"], "top"),
        density: oneOf(s.density, ["auto", "L", "M", "S"], "auto"),
        mode: oneOf(s.mode, ["pick", "distill", "standalone"], "standalone"),
        title: text(s.title),
        body: text(s.body),
        snapshot: text(s.snapshot),
        notes: text(s.notes),
        color: isColor(s.color) ? s.color : undefined,
        background: isColor(s.background) ? s.background : undefined,
        looks: readLooks(s.looks),
      } as Slide;
    });
  return { ...raw, slides };
}

function readLooks(v: unknown): Looks | undefined {
  const raw = (v ?? {}) as { title?: unknown; body?: unknown };
  return tidy({ title: readLook(raw.title) ?? undefined, body: Array.isArray(raw.body) ? raw.body.map(readLook) : [] });
}
/** 沒有內容就不佔欄位 */
function tidy({ title, body = [] }: Looks): Looks | undefined {
  const last = body.findLastIndex((l) => l !== null) + 1;
  const out: Looks = { ...(title && { title }), ...(last && { body: body.slice(0, last) }) };
  return title || last ? out : undefined;
}

/** 內容改了，樣子跟著原本那一塊走：頭尾沒變的照舊，中間塊數一樣就逐一對應 */
function follow(from: Slide, to: Slide): Slide {
  const looks = from.looks?.body;
  if (!looks || to.looks !== from.looks || contentOf(from) === contentOf(to)) return to;
  const [a, b] = [from, to].map((s) => pieces(contentOf(s)).map((u) => u.text));
  const max = Math.min(a.length, b.length);
  let head = 0;
  while (head < max && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < max - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  const body = b.map((_, i) => {
    const at = i < head ? i : i >= b.length - tail ? i - b.length + a.length : a.length === b.length ? i : -1;
    return looks[at] ?? null;
  });
  return { ...to, looks: tidy({ title: from.looks!.title, body }) };
}

export function withLook(s: Slide, key: string, patch: Look): Partial<Slide> {
  const merge = (l?: Look | null) => readLook({ ...l, ...patch });
  if (key === "t") return { looks: tidy({ ...s.looks, title: merge(s.looks?.title) ?? undefined }) };
  const body = Array.from({ length: Math.max(Number(key) + 1, s.looks?.body?.length ?? 0) }, (_, i) => s.looks?.body?.[i] ?? null);
  body[Number(key)] = merge(body[Number(key)]);
  return { looks: tidy({ ...s.looks, body }) };
}

function nextId(used: Iterable<string>) {
  let max = 0;
  for (const id of used) max = Math.max(max, Number(/^s-(\d+)$/.exec(id)?.[1] ?? 0));
  return `s-${String(max + 1).padStart(3, "0")}`;
}

const UNDO_LIMIT = 50;
const COALESCE_MS = 800;

/** slides.json 的記憶體狀態與 50 步撤銷。沒有投影片時 deck 為 null，也就不會產生檔案。 */
export class DeckStore implements Buffer {
  deck: Deck | null = null;
  private past: (Deck | null)[] = [];
  private future: (Deck | null)[] = [];
  private lastKey = "";
  private lastAt = 0;

  /** 磁碟版本進來之後 */
  loaded = () => {};

  constructor(
    private name: () => string,
    private edited: () => void,
  ) {}

  get slides() {
    return this.deck?.slides ?? [];
  }

  text() {
    return this.deck ? JSON.stringify(sorted(this.deck), null, 2) + "\n" : "";
  }

  /** 磁碟版本進來：舊的撤銷步驟已不再對應，一併清空 */
  replace(json: string) {
    this.deck = json ? parse(json) : null;
    this.past = [];
    this.future = [];
    this.lastKey = "";
    this.loaded();
  }

  /** 正文的顏色與字號。它的撤銷由編輯器負責，不佔投影片的步驟 */
  get style(): Style {
    return readStyle(this.deck?.style);
  }
  set style(next: Style) {
    const clean = readStyle(next);
    if (JSON.stringify(clean) === JSON.stringify(this.style)) return;
    const { style: _, ...rest } = this.deck ?? this.blank();
    this.deck = clean.marks.length || Object.keys(clean.kinds).length ? { ...rest, style: clean } : rest;
    this.edited();
  }

  private blank(): Deck {
    return { schema_version: 1, title: this.name(), aspect: "16:9", slides: [] };
  }

  /** key 相同的連續輸入合併為一步撤銷 */
  private commit(slides: Slide[], key = "") {
    const now = Date.now();
    if (!key || key !== this.lastKey || now - this.lastAt > COALESCE_MS) {
      this.past = [...this.past, this.deck].slice(-UNDO_LIMIT);
    }
    this.lastKey = key;
    this.lastAt = now;
    this.future = [];
    this.deck = { ...(this.deck ?? this.blank()), slides };
    this.edited();
  }

  step(direction: "undo" | "redo") {
    const [from, to] = direction === "undo" ? [this.past, this.future] : [this.future, this.past];
    if (!from.length) return;
    const empty = this.deck && { ...this.deck, slides: [] };
    to.push(this.deck);
    // 檔案已經存在，撤銷到最初時寫回空清單，而不是讓檔案停在舊內容
    const style = this.deck?.style;
    this.deck = from.pop() ?? empty;
    if (this.deck && this.deck.style !== style) this.deck = { ...this.deck, style };
    this.lastKey = "";
    this.edited();
  }

  /** 插在 after 之後，回傳新頁的 id */
  insert(items: Partial<Slide>[], after?: string) {
    const slides = [...this.slides];
    const at = after ? slides.findIndex((s) => s.id === after) + 1 : slides.length;
    const ids = slides.map((s) => s.id);
    const made = items.map((i) => {
      const id = nextId(ids);
      ids.push(id);
      return { ...defaults, ...i, id };
    });
    slides.splice(at || slides.length, 0, ...made);
    this.commit(slides);
    return made[0].id;
  }

  update(id: string, patch: Partial<Slide>, key?: string) {
    this.commit(
      this.slides.map((s) => (s.id === id ? follow(s, { ...s, ...patch }) : s)),
      key && `${id}:${key}`,
    );
  }

  /** 兩頁一起改，只算一步撤銷 */
  hand(from: string, to: string, change: (a: Slide, b: Slide) => [Partial<Slide>, Partial<Slide>]) {
    const [a, b] = [from, to].map((id) => this.slides.find((s) => s.id === id)!);
    const [x, y] = change(a, b);
    this.commit(this.slides.map((s) => (s === a ? follow(a, { ...a, ...x }) : s === b ? follow(b, { ...b, ...y }) : s)));
  }

  /** 每一頁都套用 */
  updateAll(patch: Partial<Slide> | ((s: Slide) => Partial<Slide>)) {
    this.commit(this.slides.map((s) => ({ ...s, ...(typeof patch === "function" ? patch(s) : patch) })));
  }

  remove(id: string) {
    this.commit(this.slides.filter((s) => s.id !== id));
  }

  /** 把 id 移到目前位於 index 的位置 */
  move(id: string, index: number) {
    const slides = [...this.slides];
    const from = slides.findIndex((s) => s.id === id);
    if (from < 0 || index < 0 || index >= slides.length || from === index) return;
    slides.splice(index, 0, ...slides.splice(from, 1));
    this.commit(slides);
  }

  /** 以兩頁取代一頁，只算一步撤銷 */
  split(id: string, [a, b]: [Partial<Slide>, Partial<Slide>]) {
    const slide = this.slides.find((s) => s.id === id)!;
    const second = { ...follow(slide, { ...slide, ...b }), id: nextId(this.slides.map((s) => s.id)) };
    this.commit(this.slides.flatMap((s) => (s.id === id ? [follow(s, { ...s, ...a }), second] : [s])));
  }
}

// ── 來源與切片 ─────────────────────────────────────────────

export const sourceOf = (b: Block, slice?: Source["slice"]): Source => ({
  heading_path: b.heading_path,
  block_type: b.block_type,
  ordinal: b.ordinal,
  hash: b.hash,
  slice,
});

const headingText = (md: string) => (tokenize(md)[0] as Tokens.Heading | undefined)?.text ?? "";

export function pickCard(b: Block): Partial<Slide> {
  const section = b.heading_path.at(-1) ?? "";
  const heading = b.block_type === "heading";
  return {
    mode: "pick",
    origin: "picked",
    title: heading ? headingText(b.source) : section,
    layout: heading ? "cover" : b.block_type === "quote" ? "quote" : "text",
    valign: heading || b.block_type === "quote" ? "middle" : "top",
    source: sourceOf(b),
    snapshot: b.source,
  };
}

/** 這一頁是否已經有這段內容 */
export const holds = (s: Slide, b: Block) =>
  s.source?.hash === b.hash ||
  (b.block_type === "heading" && s.title === headingText(b.source)) ||
  (b.block_type === "image" ? !!imageIn(b) && mediaOf(s).includes(imageIn(b)!) : contentOf(s).includes(b.source));

/** 正文寫進備註時去掉標記，講者看到的是乾淨的文字 */
export const noteOf = (b: Block) => plainText(b.source);
const notesOf = (s: Slide) => `\n\n${s.notes}\n\n`;
/** 備註裡是否有這一段；舊資料存的是原文 */
export const holdsNote = (s: Slide, b: Block) => !!noteOf(b) && [noteOf(b), b.source].some((t) => notesOf(s).includes(`\n\n${t}\n\n`));
export const addNote = (s: Slide, text: string): Partial<Slide> => ({ notes: [s.notes, text].filter((t) => t.trim()).join("\n\n") });
export function dropNote(s: Slide, b: Block): Partial<Slide> {
  const t = [noteOf(b), b.source].find((t) => notesOf(s).includes(`\n\n${t}\n\n`));
  return t === undefined ? {} : { notes: notesOf(s).replace(`\n\n${t}\n\n`, () => "\n\n").trim() };
}

/**
 * 每段正文在哪一頁（-1 是還沒放）。同一段可能有好幾頁都有，例如幾頁共用一個章節標題：
 * 取不早於上一段的第一頁，連接才會照順序往下，不會交叉。
 */
export function placesOf(blocks: Block[], slides: Slide[], bound: (s: Slide) => number | null | undefined): { page: number; note: boolean }[] {
  let last = 0;
  return blocks.map((b, i) => {
    const rules: [(s: Slide) => boolean, boolean][] = [[(s) => bound(s) === i, false], [(s) => holds(s, b), false], [(s) => holdsNote(s, b), true]];
    for (const [on, note] of rules) {
      const all = slides.flatMap((s, n) => (on(s) ? [n] : []));
      if (!all.length) continue;
      const page = all.find((n) => n >= last) ?? all[0];
      last = Math.max(last, page);
      return { page, note };
    }
    return { page: -1, note: false };
  });
}

const imageIn = (b: Block) => /^!\[[^\]]*\]\(<?([^)>\s]+)>?\)$/.exec(b.source)?.[1];

/** 把一段正文加進既有的一頁 */
export function inject(s: Slide, b: Block): Partial<Slide> {
  const content = contentOf(s);
  const media = mediaOf(s);
  const heading = b.block_type === "heading";
  if (!s.title && !content && !media.length && !s.source) return { ...pickCard(b), notes: s.notes };
  if (heading && !s.title) return { title: headingText(b.source) };
  const image = imageIn(b);
  if (image && !media.length && s.layout !== "cover") return { media: image, layout: "split" };
  if (image && s.layout === "grid" && media.length && media.length < 4) return { media: [...media, image] };
  const source = heading ? `**${headingText(b.source)}**` : b.source;
  // 直接上屏的頁只能對應一段原文；加入第二段後改為可編輯，仍追蹤原本那段的改動
  return { mode: s.mode === "pick" ? "distill" : s.mode, body: [content, source].filter(Boolean).join("\n\n") };
}

/** 放進圖片：一張時圖文並排，兩張以上排成格子，最多四張 */
export function addImages(s: Slide, names: string[]): Partial<Slide> {
  const media = [...mediaOf(s), ...names].slice(0, 4);
  return { media: media.length > 1 ? media : media[0], layout: media.length > 1 || s.layout === "grid" ? "grid" : "split" };
}

export const distillCard = (b: Block): Partial<Slide> => ({
  mode: "distill",
  origin: "picked",
  title: b.heading_path.at(-1) ?? "",
  source: sourceOf(b),
  snapshot: b.source,
  notes: b.source,
});

type Sliceable = { head: string[]; rows: string[]; tail: string[]; key: "rows" | "lines" };

function sliceable(md: string, type: string): Sliceable | null {
  const lines = md.split("\n");
  if (type === "table") return { head: lines.slice(0, 2), rows: lines.slice(2), tail: [], key: "rows" };
  if (type !== "code") return null;
  const fence = /^\s*(`{3,}|~{3,})/.exec(lines[0]);
  if (!fence) return { head: [], rows: lines, tail: [], key: "lines" };
  const closed = lines.length > 1 && lines.at(-1)!.trim().startsWith(fence[1]);
  return {
    head: [lines[0]],
    rows: lines.slice(1, closed ? -1 : undefined),
    tail: [closed ? lines.at(-1)! : fence[1]],
    key: "lines",
  };
}

/** "3-8" 或 "3"；超出範圍的部分收進有效區間 */
function range(value: string | undefined, count: number): [number, number] {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(value ?? "");
  if (!m || !count) return [1, count];
  const a = Math.min(Math.max(1, +m[1]), count);
  return [a, Math.min(Math.max(a, +(m[2] ?? m[1])), count)];
}

export function sliceInfo(s: Slide) {
  const parts = s.mode === "pick" && s.source ? sliceable(s.snapshot, s.source.block_type) : null;
  if (!parts || !s.source) return null;
  const [from, to] = range(s.source.slice?.[parts.key], parts.rows.length);
  return { ...parts, from, to, count: parts.rows.length };
}

/** 實際上屏的 Markdown */
export function contentOf(s: Slide): string {
  if (s.mode !== "pick") return s.body;
  if (s.source?.block_type === "heading") return ""; // 標題文字已在 title
  const info = sliceInfo(s);
  if (!info) return s.snapshot;
  return [...info.head, ...info.rows.slice(info.from - 1, info.to), ...info.tail].join("\n");
}

export const mediaOf = (s: Slide): string[] =>
  (Array.isArray(s.media) ? s.media : [s.media]).filter((m): m is string => typeof m === "string" && !!m);

/** 內容的最小可拆單位：單一列表取列表項，否則取頂層區塊 */
export function units(md: string): { raw: string; tokens: Token[] }[] {
  const tokens = tokenize(md);
  if (tokens.length === 1 && tokens[0].type === "list") {
    return (tokens[0] as Tokens.List).items.map((i) => ({
      raw: i.raw.trimEnd(),
      // 緊湊列表項的內文沒有段落包裹；獨立成卡片時補上，否則會是裸露的文字節點
      tokens: i.tokens.map((t) => (t.type === "text" ? ({ ...t, type: "paragraph" } as Token) : t)),
    }));
  }
  return tokens.map((t) => ({ raw: t.raw.trimEnd(), tokens: [t] }));
}

// ── 一頁裡的每一塊 ─────────────────────────────────────────

type Unit = { mark: string; text: string };
const isList = (md: string) => {
  const t = tokenize(md);
  return t.length === 1 && t[0].type === "list";
};

/** 內容逐塊拆開；mark 是清單符號，編輯時不出現 */
export function pieces(md: string): Unit[] {
  const list = isList(md);
  return units(md).map(({ raw }) => {
    const mark = list ? /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/.exec(raw)?.[0] ?? "" : /^#{1,6}\s+/.exec(raw)?.[0] ?? "";
    return { mark, text: raw.slice(mark.length) };
  });
}

/** 改動這一頁自己的內容。原文頁從此有自己的內容；來源的原文已經不在頁上時，也不再追蹤它 */
function rewrite(s: Slide, body: string, removed = false): Partial<Slide> {
  const gone = !body.trim() || (removed && contentOf(s).includes(s.snapshot) && !body.includes(s.snapshot) && !isList(s.snapshot));
  return {
    body,
    ...(s.mode === "pick" && { mode: "distill" as const }),
    ...(removed && gone && s.source && { mode: "standalone" as const, source: undefined, snapshot: "" }),
  };
}
const joined = (s: Slide, all: Unit[]) => all.map((u) => u.mark + u.text).join(isList(contentOf(s)) ? "\n" : "\n\n");

export function withPiece(s: Slide, n: number, text: string): Partial<Slide> {
  const all = pieces(contentOf(s));
  // 超出現有塊數就是在最後加一塊；清單裡的加成同一種項目
  if (n >= all.length) return rewrite(s, joined(s, [...all, { mark: all[0]?.mark.replace(/^#+\s+/, "").replace(/\[[xX]\]/, "[ ]") ?? "", text }]));
  return rewrite(s, joined(s, all.map((u, i) => (i === n ? { ...u, text } : u))));
}
export function withoutPiece(s: Slide, n: number): Partial<Slide> {
  return rewrite(s, joined(s, pieces(contentOf(s)).filter((_, i) => i !== n)), true);
}

/** 把一段正文從這一頁拿出來；null 代表這頁就是由它而來，整頁不需要了 */
export function eject(s: Slide, b: Block, bound: boolean): Partial<Slide> | null {
  const image = imageIn(b);
  const patch: Partial<Slide> = {};
  if (b.block_type === "heading" && s.title === headingText(b.source)) patch.title = "";
  if (image && mediaOf(s).includes(image)) {
    const media = mediaOf(s).filter((m) => m !== image);
    patch.media = media.length > 1 ? media : media[0];
  }
  if (s.mode === "pick" && bound) {
    if (!mediaOf({ ...s, ...patch }).length) return null;
    return { ...patch, mode: "standalone", source: undefined, snapshot: "", body: "", title: "" };
  }
  const content = contentOf(s);
  const source = b.block_type === "heading" ? `**${headingText(b.source)}**` : b.source;
  // 比對整塊，避免從別的段落中間挖掉一截
  const at = `\n\n${content}\n\n`.indexOf(`\n\n${source}\n\n`);
  if (at >= 0) patch.body = [content.slice(0, Math.max(0, at - 2)), content.slice(at + source.length + 2)].filter(Boolean).join("\n\n");
  if (patch.body !== undefined && s.mode === "pick") patch.mode = "distill";
  // 這頁已經寫成自己的話：留下文字，只是不再連著正文
  if (bound || s.source?.hash === b.hash) Object.assign(patch, { mode: "standalone", source: undefined, snapshot: "", body: patch.body ?? content });
  const next = { ...s, ...patch };
  return next.title || contentOf(next) || mediaOf(next).length ? patch : null;
}

/** 內容過多時對半拆頁；無法拆時回傳 null */
export function halve(s: Slide): [Partial<Slide>, Partial<Slide>] | null {
  const info = sliceInfo(s);
  if (info) {
    const n = info.to - info.from + 1;
    if (n < 2) return null;
    const mid = info.from + Math.ceil(n / 2) - 1;
    const cut = (r: string) => ({ source: { ...s.source!, slice: { [info.key]: r } } });
    return [cut(`${info.from}-${mid}`), cut(`${mid + 1}-${info.to}`)];
  }
  if (s.mode === "pick") return null;
  const all = units(s.body);
  if (all.length < 2) return null;
  const list = tokenize(s.body)[0].type === "list" && tokenize(s.body).length === 1;
  const join = (u: typeof all) => u.map((x) => x.raw).join(list ? "\n" : "\n\n");
  const mid = Math.ceil(all.length / 2);
  return [{ body: join(all.slice(0, mid)) }, { body: join(all.slice(mid)) }];
}

/** 採用新原文。手寫的 body 永不改動；備註只有在用戶沒改過時才跟著更新。 */
export function adoptSource(s: Slide, b: Block): Partial<Slide> {
  const patch: Partial<Slide> = { source: sourceOf(b, s.source?.slice), snapshot: b.source };
  if (s.mode === "distill" && s.notes === s.snapshot) patch.notes = b.source;
  if (s.mode === "pick" && b.block_type === "heading" && s.title === headingText(s.snapshot)) {
    patch.title = headingText(b.source);
  }
  return patch;
}

/** 保留畫面、只重釘哈希。distill 的 snapshot 不上屏，可一併更新以便下次比對。 */
export const repinSource = (s: Slide, b: Block): Partial<Slide> => ({
  source: sourceOf(b, s.source?.slice),
  ...(s.mode === "distill" ? { snapshot: b.source } : {}),
});

export const detach = (s: Slide): Partial<Slide> => ({
  mode: "standalone",
  source: undefined,
  body: contentOf(s),
  snapshot: "",
});

/** #slug 對應的投影頁；全應用與所有匯出共用這一條規則 */
export function pageFor(slug: string, { blocks, links }: Analysis): string | undefined {
  const at = blocks.findIndex((b) => b.heading?.slug === slug);
  return links.find((l) => (at >= 0 && l.block === at) || (l.slug !== "" && l.slug === slug))?.id;
}

export function slugOf(href: string) {
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return href.slice(1);
  }
}

/** 由投影片寫出正文草稿 */
export function draftOf(slides: Slide[]): string {
  const page = (s: Slide) => {
    const level = s.layout === "cover" ? "#" : "##";
    const media = mediaOf(s).map((m) => `![](${m})`);
    return [s.title && `${level} ${s.title}`, contentOf(s), ...media].map((x) => x.trim()).filter(Boolean).join("\n\n");
  };
  return slides.map(page).filter(Boolean).join("\n\n") + "\n";
}

/** 只供顯示的頁面清單 */
export const slidesIn = (json: string): Slide[] => (json ? parse(json).slides : []);

/** 兩份投影清單逐頁對照。以頁的 id 配對，因此調過順序仍對得上。 */
export function compareDecks(now: string, then: string): Comparison {
  const [a, b] = [now, then].map(slidesIn);
  const show = (s: Slide): Passage => ({
    text: [
      s.title,
      plainText(contentOf(s)),
      mediaOf(s).length && `圖片：${mediaOf(s).join("、")}`,
      s.notes && `備註：${s.notes}`,
      `${LAYOUT_NAME[s.layout]}，水平${ALIGN_NAME[s.align]}，垂直${VALIGN_NAME[s.valign]}，字號${s.density === "auto" ? "自動" : s.density}`,
      s.looks && `文字樣式 ${JSON.stringify(s.looks)}`,
      (s.color || s.background) && `文字色 ${s.color ?? "預設"}，底色 ${s.background ?? "預設"}`,
    ]
      .filter(Boolean)
      .join("\n"),
    start: 0,
    end: 0,
    level: null,
  });
  const left = a.map(show);
  let last = -1;
  return {
    left,
    related: true,
    right: b.map((s) => {
      const page = show(s);
      const at = a.findIndex((x) => x.id === s.id);
      const moved = at >= 0 && at < last;
      last = Math.max(last, at);
      return { ...page, link: at < 0 ? null : at, same: at >= 0 && left[at].text === page.text, moved };
    }),
  };
}
