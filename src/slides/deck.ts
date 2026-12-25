import type { Token, Tokens } from "marked";
import type { Analysis, Block, Comparison, Link, Passage } from "../shared/api";
import { isColor, readLook, readStyle, type Look, type Style } from "../shared/ink";
import { plainText, tokenize } from "../shared/render";
import type { Buffer } from "../shared/session";
import { undoSteps } from "../shared/writing";

export const LAYOUTS = ["cover", "text", "split", "grid", "quote"] as const;
export type Layout = (typeof LAYOUTS)[number];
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
  /** 後來放進這一頁的其他段落，各自記得取自正文哪裡 */
  parts?: Part[];
  media?: string | string[];
  notes: string;
  /** 這一頁的文字色與底色 */
  color?: string;
  background?: string;
  /** 個別文字塊的字號與顏色；body 依序對應 pieces() */
  looks?: Looks;
};
/** as 是它在頁上現在的樣子，在頁上改了字也跟著變 */
export type Part = { source: Source; snapshot: string; at: "title" | "body" | "media" | "notes"; as: string };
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
function readSource(v: unknown): Source | undefined {
  if (!v || typeof v !== "object") return undefined;
  const s = v as Source;
  return { ...s, heading_path: Array.isArray(s.heading_path) ? s.heading_path : [], ordinal: Number(s.ordinal) || 0, hash: text(s.hash) };
}
function readParts(v: unknown): Part[] | undefined {
  const all = (Array.isArray(v) ? v : []).flatMap((p): Part[] => {
    const source = readSource(p?.source);
    return source && text(p.as) ? [{ source, snapshot: text(p.snapshot), at: oneOf(p.at, ["title", "body", "media", "notes"], "body"), as: p.as }] : [];
  });
  return all.length ? all : undefined;
}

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
      return {
        ...defaults,
        ...s,
        id,
        source: readSource(s.source),
        parts: readParts(s.parts),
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

/** 內容改了，記著的來源與樣子跟著走 */
const follow = (from: Slide, to: Slide) => followLooks(from, followParts(from, to));

const tidyLines = (md: string) => md.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
/** 整行整段地包含，不會只對上別的句子中間的幾個字 */
const has = (content: string, piece: string) => !!piece.trim() && `\n${tidyLines(content)}\n`.includes(`\n${tidyLines(piece)}\n`);
const held = (s: Slide, p: Part) =>
  p.at === "title" ? !!s.title.trim() : p.at === "media" ? mediaOf(s).includes(p.as) : has(p.at === "notes" ? s.notes : contentOf(s), p.as);

/** 整段換成別的字；頁上找不到原本那段就回傳 null */
function swap(content: string, old: string, next: string): string | null {
  if (!has(content, old)) return null;
  const [whole, was] = `\n${content}\n`.includes(`\n${old}\n`) ? [content, old] : [tidyLines(content), tidyLines(old)];
  return `\n${whole}\n`.replace(`\n${was}\n`, () => `\n${next}\n`).slice(1, -1);
}

/** 在頁上改了字的那一段仍然是同一段；已經拿掉的就不再記著 */
function followParts(from: Slide, to: Slide): Slide {
  if (!to.parts) return to;
  const raw = (s: Slide) => pieces(contentOf(s)).map((u) => u.mark + u.text);
  const lines = (s: Slide) => tidyLines(s.notes).split("\n\n");
  let parts = to.parts;
  for (const [at, a, b] of [["body", raw(from), raw(to)], ["notes", lines(from), lines(to)]] as const) {
    let head = 0;
    while (head < Math.min(a.length, b.length) && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < Math.min(a.length, b.length) - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
    const next = b.slice(head, b.length - tail);
    if (a.length - tail - head !== 1 || !next.length) continue;
    const old = tidyLines(a[head]);
    parts = parts.map((p) => {
      // 這一步才放進來或換過的，記的已經是新的樣子
      if (p.at !== at || !from.parts?.includes(p) || !has(p.as, old)) return p;
      const as = `\n${tidyLines(p.as)}\n`.replace(`\n${old}\n`, () => `\n${next.join("\n\n")}\n`);
      return { ...p, as: as.slice(1, -1) };
    });
  }
  parts = parts.filter((p) => held(to, p));
  return { ...to, parts: parts.length ? parts : undefined };
}

/** 頭尾沒變的照舊，中間塊數一樣就逐一對應 */
function followLooks(from: Slide, to: Slide): Slide {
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

const COALESCE_MS = 800;

/** slides.json 的記憶體狀態與撤銷。沒有投影片時 deck 為 null，也就不會產生檔案。 */
/** 順序變了：是哪一頁被移動 */
function moved(was: Slide[], now: Slide[]) {
  const i = now.findIndex((s, i) => was[i] !== s);
  if (i < 0) return undefined;
  const rest = (list: Slide[], s: Slide) => list.filter((x) => x !== s);
  const still = rest(now, was[i]);
  return rest(was, was[i]).every((s, k) => s === still[k]) ? was[i] : now[i];
}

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
      this.past = [...this.past, this.deck].slice(-undoSteps());
    }
    this.lastKey = key;
    this.lastAt = now;
    this.future = [];
    this.deck = { ...(this.deck ?? this.blank()), slides };
    this.edited();
  }

  /** 回傳剛回來或改變的那一頁，畫面就到那裡 */
  step(direction: "undo" | "redo"): string | null {
    const was = this.slides;
    const [from, to] = direction === "undo" ? [this.past, this.future] : [this.future, this.past];
    if (!from.length) return null;
    const empty = this.deck && { ...this.deck, slides: [] };
    // 看不出差別的一步不算一步
    const same = JSON.stringify(was);
    while (from.length > 1 && JSON.stringify(from.at(-1)?.slides ?? []) === same) to.push(from.pop()!);
    to.push(this.deck);
    // 檔案已經存在，撤銷到最初時寫回空清單，而不是讓檔案停在舊內容
    const style = this.deck?.style;
    this.deck = from.pop() ?? empty;
    if (this.deck && this.deck.style !== style) this.deck = { ...this.deck, style };
    this.lastKey = "";
    this.edited();
    const now = this.slides;
    const ids = new Set(now.map((s) => s.id));
    const lost = was.findIndex((s) => !ids.has(s.id));
    const before = new Set(was);
    const page = now.find((s) => !before.has(s)) ?? (lost >= 0 ? now[Math.max(0, lost - 1)] : moved(was, now));
    return page?.id ?? null;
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

  /** 牽動好幾頁的改動，只算一步撤銷 */
  rework(change: (slides: Slide[]) => Slide[]) {
    const was = new Map(this.slides.map((s) => [s.id, s]));
    this.commit(change(this.slides).map((s) => (was.has(s.id) && was.get(s.id) !== s ? follow(was.get(s.id)!, s) : s)));
  }

  /** 還沒放進去的新頁 */
  fresh(page: Partial<Slide>): Slide {
    return { ...defaults, ...page, id: nextId(this.slides.map((s) => s.id)) };
  }

  /** 正文只是換了排法、字沒變：連著的頁改記新的樣子，不算一步 */
  regroup(blocks: Block[], links: Link[]) {
    const letters = (md: string) => plainText(md).replace(/[\s•●■◆]/g, "");
    const at = new Map(links.filter((l) => l.status !== "matched").map((l) => [l.id, l.block]));
    /** 同一段字的新位置；字真的變了就沒有 */
    const same = (id: string, snapshot: string) => {
      const b = blocks[at.get(id) ?? -1];
      const [now, was] = [letters(b?.source ?? ""), letters(snapshot)];
      return now && was && (now.includes(was) || was.includes(now)) ? b : undefined;
    };
    const slides = this.slides.map((s) => {
      const b = s.source && same(s.id, s.snapshot);
      const parts = s.parts?.map((p, n) => {
        const to = same(partId(s.id, n), p.snapshot);
        return to ? pinned(p, to) : p;
      });
      const moved = parts?.some((p, n) => p !== s.parts![n]);
      return b || moved ? { ...s, ...(b && repinSource(s, b)), ...(moved && { parts }) } : s;
    });
    if (!this.deck || slides.every((s, i) => s === this.slides[i])) return;
    this.deck = { ...this.deck, slides };
    this.edited();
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

const imageIn = (b: Block) => /^!\[[^\]]*\]\(<?([^)>\s]+)>?\)$/.exec(b.source)?.[1];
/** 標題放進內容裡時是粗體的一段 */
const bodyOf = (b: Block) => (b.block_type === "heading" ? `**${headingText(b.source)}**` : b.source);

/** 正文寫進備註時去掉標記，講者看到的是乾淨的文字 */
export const noteOf = (b: Block) => plainText(b.source);
const inNotes = (s: Slide, t: string) => !!t && `\n\n${s.notes}\n\n`.includes(`\n\n${t}\n\n`);
/** 備註裡是否有這一段；舊資料存的是原文 */
export const holdsNote = (s: Slide, b: Block) => !!noteOf(b) && [noteOf(b), b.source].some((t) => inNotes(s, t));
export const addNote = (s: Slide, text: string): Partial<Slide> => ({ notes: [s.notes, text].filter((t) => t.trim()).join("\n\n") });
export const note = (s: Slide, b: Block): Partial<Slide> => ({ ...addNote(s, noteOf(b)), parts: withPart(s, b, "notes", noteOf(b)) });
export function dropNote(s: Slide, b: Block, part?: Part): Partial<Slide> {
  const t = [part?.as ?? "", noteOf(b), b.source].find((t) => inNotes(s, t));
  if (t === undefined) return {};
  return { notes: `\n\n${s.notes}\n\n`.replace(`\n\n${t}\n\n`, () => "\n\n").trim(), ...(part && { parts: s.parts?.filter((p) => p !== part) }) };
}

const withPart = (s: Slide, b: Block, at: Part["at"], as: string): Part[] => [...(s.parts ?? []), { source: sourceOf(b), snapshot: b.source, at, as }];

// ── 正文的哪一段在哪一頁 ───────────────────────────────────

const PART = "\n";
const partId = (id: string, n: number) => `${id}${PART}${n}`;
/** 交給後端找來源的清單：每頁一筆，後來放進去的每一段也各一筆 */
export const cardsOf = (slides: Slide[]) =>
  slides.flatMap(({ id, title, source, snapshot, parts }) => [
    { id, title, source, snapshot },
    ...(parts ?? []).map((p, n) => ({ id: partId(id, n), title: "", source: p.source, snapshot: p.snapshot })),
  ]);

/** 內容相同的段落算一筆；all 是它們的序號 */
type Known = { b: Block; all: number[]; title: string; image?: string; body: string };
type Index = { hashes: Map<string, number[]>; lines: Map<string, Known[]>; notes: () => Map<string, Known[]> };
const indexes = new WeakMap<Block[], Index>();
/** 正文沒變就不必重算；以每段的第一行為索引 */
function indexOf(blocks: Block[]): Index {
  const old = indexes.get(blocks);
  if (old) return old;
  const add = <T,>(map: Map<string, T[]>, key: string, v: T) => {
    const list = map.get(key);
    if (list) list.push(v);
    else map.set(key, [v]);
  };
  const first = (md: string) => tidyLines(md).split("\n", 1)[0];
  const alike = new Map<string, number[]>();
  const hashes = new Map<string, number[]>();
  blocks.forEach((b, i) => (add(alike, b.source, i), add(hashes, b.hash, i)));
  const lines = new Map<string, Known[]>();
  const all = [...alike.values()].map((all): Known => {
    const b = blocks[all[0]];
    const heading = b.block_type === "heading" ? headingText(b.source) : "";
    const k = { b, all, title: heading, image: imageIn(b), body: heading ? `**${heading}**` : b.source };
    for (const key of new Set([first(k.body), first(b.source), k.title, k.image ?? ""])) if (key) add(lines, key, k);
    return k;
  });
  let notes: Map<string, Known[]> | undefined;
  const made: Index = {
    hashes,
    lines,
    // 多數頁沒有備註，用到才算
    notes: () => {
      if (!notes) {
        notes = new Map();
        for (const k of all) for (const key of new Set([first(noteOf(k.b)), first(k.b.source)])) if (key) add(notes, key, k);
      }
      return notes;
    },
  };
  indexes.set(blocks, made);
  return made;
}

/** page 是 -1 代表還沒放；bound 是整頁由它而來；loose 是只有標題的字相同，並不是放進去的 */
export type Place = { page: number; note: boolean; bound?: boolean; loose?: boolean; part?: Part };

/**
 * 每段正文在哪一頁。放進去時就記著是哪一段；沒有記錄的（舊檔案、別的工具寫的）才比對文字，
 * 而且一頁上的一段只對應正文的一處，取離這一頁來源最近的，別處相同的字不會跟著連過來。
 * 幾頁共用一個章節標題時，取不早於上一段的第一頁，連接才會照順序往下，不會交叉。
 */
export function placesOf(blocks: Block[], slides: Slide[], links: Link[]): Place[] {
  const at = new Map(links.map((l) => [l.id, l.block]));
  const known = indexOf(blocks);
  const seek = (id: string, s: Source) => {
    const near = (b: Block) => +(b.heading_path.join("\n") === s.heading_path.join("\n")) * 2 + +(b.ordinal === s.ordinal);
    let best = -1;
    if (!at.has(id)) for (const i of known.hashes.get(s.hash) ?? []) if (best < 0 || near(blocks[i]) > near(blocks[best])) best = i;
    return at.get(id) ?? best;
  };
  const on = blocks.map((): Place[] => []);
  let near = 0;
  slides.forEach((s, page) => {
    const mine = new Set<number>();
    const claim = (i: number, how: Omit<Place, "page">) => i >= 0 && !mine.has(i) && (mine.add(i), on[i].push({ page, ...how }));
    const from = s.source ? seek(s.id, s.source) : -1;
    claim(from, { note: false, bound: true });
    s.parts?.forEach((part, n) => held(s, part) && claim(seek(partId(s.id, n), part.source), { note: part.at === "notes", part }));
    if (from >= 0) near = from;
    const closest = (all: number[], before = false) =>
      all.reduce((a, b) => {
        const far = (i: number) => Math.abs(i - near) + (before && i > near ? blocks.length : 0);
        return far(b) < far(a) ? b : a;
      });
    // 先用這一頁有的每一行去找可能的段落，不必拿全文每一段來比
    const content = contentOf(s);
    const lines = new Set([...tidyLines(content).split("\n"), ...mediaOf(s)]);
    const notes = s.notes.trim() ? new Set(tidyLines(s.notes).split("\n")) : null;
    const maybe = new Set<Known>([...lines, s.title].flatMap((l) => known.lines.get(l) ?? []));
    if (notes) for (const l of notes) for (const k of known.notes().get(l) ?? []) maybe.add(k);
    for (const k of [...maybe].sort((a, b) => a.all[0] - b.all[0])) {
      const { b, all, title, image, body } = k;
      if (all.some((i) => mine.has(i))) continue;
      if (has(content, body) || has(content, b.source) || (image && mediaOf(s).includes(image))) claim(closest(all), { note: false });
      else if (title && s.title === title) claim(closest(all, true), { note: false, loose: true });
      else if (notes && holdsNote(s, b)) claim(closest(all), { note: true });
    }
    near = Math.max(near, ...mine);
  });
  let last = 0;
  return on.map((all) => {
    const list = all.some((p) => p.bound) ? all.filter((p) => p.bound) : all.some((p) => !p.note) ? all.filter((p) => !p.note) : all;
    if (!list.length) return { page: -1, note: false };
    const place = list.find((p) => p.page >= last) ?? list[0];
    last = Math.max(last, place.page);
    return place;
  });
}

/** 頁上的一塊取自正文哪一段；找不到就是這一頁的第一段 */
export function originOf(blocks: Block[], places: Place[], page: number, s: Slide, key?: string): number {
  const mine = places.flatMap((p, i) => (p.page === page ? [i] : []));
  const piece = key === undefined || key === "t" || key[0] === "m" ? "" : (pieces(contentOf(s))[Number(key)] ?? { mark: "", text: "" });
  const raw = piece && piece.mark + piece.text;
  const exact = mine.find((i) => {
    const [b, part] = [blocks[i], places[i].part];
    if (key === "t") return part ? part.at === "title" : b.block_type === "heading" && s.title === headingText(b.source);
    if (key?.[0] === "m") return imageIn(b) === mediaOf(s)[Number(key.slice(1))];
    return !!raw && !places[i].note && has(part?.as ?? `${bodyOf(b)}\n${b.source}`, raw);
  });
  return exact ?? mine[0] ?? -1;
}

/** 把一段正文加進既有的一頁 */
export function inject(s: Slide, b: Block): Partial<Slide> {
  const content = contentOf(s);
  const media = mediaOf(s);
  if (!s.title && !content && !media.length && !s.source) return { ...pickCard(b), notes: s.notes };
  if (b.block_type === "heading" && !s.title) return { title: headingText(b.source), parts: withPart(s, b, "title", headingText(b.source)) };
  const image = imageIn(b);
  const picture = image ? { parts: withPart(s, b, "media", image) } : {};
  if (image && !media.length && s.layout !== "cover") return { media: image, layout: "split", ...picture };
  if (image && s.layout === "grid" && media.length && media.length < 4) return { media: [...media, image], ...picture };
  // 直接上屏的頁只能對應一段原文；加入第二段後改為可編輯，仍追蹤原本那段的改動
  return { mode: s.mode === "pick" ? "distill" : s.mode, body: [content, bodyOf(b)].filter(Boolean).join("\n\n"), parts: withPart(s, b, "body", bodyOf(b)) };
}

/** 幾段正文合成一頁：第一個標題當標題，其餘照順序排下去 */
export function gather(list: Block[]): Partial<Slide> {
  if (list.length === 1) return pickCard(list[0]);
  const lead = list.find((b) => b.block_type === "heading") ?? list.find((b) => !imageIn(b));
  let page: Slide = { ...defaults, id: "", origin: "picked" };
  if (lead) {
    page = { ...page, ...pickCard(lead) };
    if (list.some((b) => b.block_type !== "heading")) page = { ...page, layout: "text", valign: "top" };
  } else page = { ...page, title: list[0].heading_path.at(-1) ?? "", layout: "grid", media: imageIn(list[0]), parts: withPart(page, list[0], "media", imageIn(list[0])!) };
  for (const b of list) if (b !== (lead ?? list[0])) page = { ...page, ...inject(page, b) };
  const { id: _, ...rest } = page;
  return rest;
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

/** 第 from 塊搬到原本第 to 塊的前面（to 等於塊數就是最後）；樣子和出處一起走。沒有變就回傳 null */
export function movePiece(s: Slide, from: number, to: number): Partial<Slide> | null {
  const all = pieces(contentOf(s));
  if (from === to || from + 1 === to || !all[from] || to < 0 || to > all.length) return null;
  const order = all.map((_, i) => i).filter((i) => i !== from);
  order.splice(to > from ? to - 1 : to, 0, from);
  // 編號留在位置上，不跟著字走
  const numbered = isList(contentOf(s)) && all.every((u) => /^\s*\d/.test(u.mark));
  const body = joined(s, order.map((i, at) => (numbered ? { ...all[i], mark: all[at].mark } : all[i])));
  // 換了位置就黏成一塊的（例如兩張清單碰在一起）不動，免得樣子套錯
  if (pieces(body).length !== all.length) return null;
  const raw = all.map((u) => tidyLines(u.mark + u.text));
  const parts = s.parts?.map((p) => {
    if (p.at !== "body") return p;
    const own = pieces(p.as).map((u) => tidyLines(u.mark + u.text));
    const start = raw.findIndex((_, i) => own.every((t, k) => raw[i + k] === t));
    if (start < 0) return p;
    // 別的塊插進中間時，記著比較長的那一段
    const runs: number[][] = [[]];
    for (const i of order) i >= start && i < start + own.length ? runs.at(-1)!.push(i) : runs.at(-1)!.length && runs.push([]);
    const kept = runs.reduce((a, b) => (b.length > a.length ? b : a));
    return { ...p, as: joined(s, kept.map((i) => (numbered ? { ...all[i], mark: all[order.indexOf(i)].mark } : all[i]))) };
  });
  const looks = s.looks?.body && tidy({ title: s.looks.title, body: order.map((i) => s.looks!.body![i] ?? null) });
  return { ...rewrite(s, body), ...(parts && { parts }), ...(looks && { looks }) };
}
export function moveMedia(s: Slide, from: number, to: number): Partial<Slide> | null {
  const all = mediaOf(s);
  if (from === to || from + 1 === to || !all[from]) return null;
  const rest = all.filter((_, i) => i !== from);
  rest.splice(to > from ? to - 1 : to, 0, all[from]);
  return { media: rest };
}

/** 拿掉整整一塊，避免從別的段落中間挖掉一截；沒有這塊時回傳 null */
function without(content: string, piece: string): string | null {
  for (const gap of ["\n\n", "\n"]) {
    const at = `${gap}${content}${gap}`.indexOf(`${gap}${piece}${gap}`);
    if (at >= 0) return [content.slice(0, Math.max(0, at - gap.length)), content.slice(at + piece.length + gap.length)].filter(Boolean).join(gap);
  }
  return null;
}

/** 把一段正文從這一頁拿出來；null 代表這頁就是由它而來，整頁不需要了 */
export function eject(s: Slide, b: Block, { bound, part }: Pick<Place, "bound" | "part">): Partial<Slide> | null {
  const image = imageIn(b);
  const patch: Partial<Slide> = part ? { parts: s.parts?.filter((p) => p !== part) } : {};
  if (part ? part.at === "title" : b.block_type === "heading" && s.title === headingText(b.source)) patch.title = "";
  if (image && mediaOf(s).includes(image)) {
    const media = mediaOf(s).filter((m) => m !== image);
    patch.media = media.length > 1 ? media : media[0];
  }
  if (s.mode === "pick" && bound) {
    if (!mediaOf({ ...s, ...patch }).length) return null;
    return { ...patch, mode: "standalone", source: undefined, snapshot: "", body: "", title: "" };
  }
  const content = contentOf(s);
  const rest = part && part.at !== "body" ? null : (without(content, part?.as ?? bodyOf(b)) ?? without(content, b.source));
  if (rest !== null) patch.body = rest;
  if (patch.body !== undefined && s.mode === "pick") patch.mode = "distill";
  // 這頁已經寫成自己的話：留下文字，只是不再連著正文
  if (bound) Object.assign(patch, { mode: "standalone", source: undefined, snapshot: "", body: patch.body ?? content });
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

/** 採用新原文。原文還照樣在頁上就換掉那一段，手寫的 body 永不改動；備註只有在用戶沒改過時才跟著更新。 */
export function adoptSource(s: Slide, b: Block): Partial<Slide> {
  const patch: Partial<Slide> = { source: sourceOf(b, s.source?.slice), snapshot: b.source };
  const body = s.mode === "distill" ? swap(s.body, s.snapshot, b.source) : null;
  if (body !== null) patch.body = body;
  if (s.mode === "distill" && s.notes === s.snapshot) patch.notes = b.source;
  if (b.block_type === "heading" && s.source?.block_type === "heading" && s.title === headingText(s.snapshot)) {
    patch.title = headingText(b.source);
  }
  return patch;
}

/** 這一頁和別的段落放在一起時，原文拆成兩段就在原處換成兩段，不必拆頁；做不到就回傳 null */
export function adoptBoth(s: Slide, a: Block, b: Block): Partial<Slide> | null {
  const body = s.mode === "distill" ? swap(s.body, s.snapshot, `${a.source}\n\n${b.source}`) : null;
  return body === null ? null : { ...adoptSource(s, a), body, parts: withPart(s, b, "body", b.source) };
}

const pinned = (p: Part, b: Block): Part => ({ ...p, source: sourceOf(b), snapshot: b.source });

/** 後來放進這一頁、原文又改過的段落；to 是正文現在的樣子，拆成兩段時有兩個 */
export type Change = { part: Part; status: Link["status"]; to: Block[] };
export function changesOf(s: Slide, links: Map<string, Link>, blocks: Block[]): Change[] {
  return (s.parts ?? []).flatMap((part, n) => {
    const { status, block } = links.get(partId(s.id, n)) ?? {};
    if ((status !== "modified" && status !== "split") || block == null || part.at === "media" || !held(s, part)) return [];
    const to = blocks.slice(block, block + (status === "split" ? 2 : 1)).filter((b) => noteOf(b));
    // 剛換好、還沒重新比對，或這一頁剛拿掉別段、序號還沒跟上
    return to.length && !blocks.some((b) => b.hash === part.source.hash) ? [{ part, status, to }] : [];
  });
}
/** 那一段現在在頁上的字 */
export const shownPart = (s: Slide, p: Part) => (p.at === "title" ? s.title : p.as);
/** 頁上那一段換成正文現在的字，別的段落不動 */
export function adoptPart(s: Slide, { part, to }: Change): Partial<Slide> {
  const form = (b: Block) => (part.at === "title" ? headingText(b.source) || plainText(b.source) : part.at === "notes" ? noteOf(b) : bodyOf(b));
  // 兩段在正文併成一段時，換過的那一段已經有全部的字，這一段就不再重複
  const there = new Set([part.at === "body" ? s.source : undefined, ...(s.parts ?? []).filter((p) => p !== part && p.at === part.at).map((p) => p.source)].map((x) => x?.hash));
  const next = to.filter((b) => !there.has(b.hash)).map((b): Part => ({ ...pinned(part, b), as: form(b) }));
  const parts = s.parts?.flatMap((p) => (p === part ? next : [p]));
  const put = (content: string) => (next.length ? swap(content, part.as, next.map((p) => p.as).join("\n\n")) : without(content, part.as)) ?? content;
  if (part.at === "title") return { title: next[0]?.as ?? s.title, parts };
  return part.at === "notes" ? { notes: put(s.notes), parts } : { ...rewrite(s, put(contentOf(s))), parts };
}
/** 頁上的字留著，只記下正文現在的樣子，下次再改才會再標 */
export const keepPart = (s: Slide, { part, to }: Change): Partial<Slide> => ({ parts: s.parts?.map((p) => (p === part ? pinned(p, to[0]) : p)) });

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
  return links.find((l) => (at >= 0 && l.block === at) || (l.slug !== "" && l.slug === slug))?.id.split(PART)[0];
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
      // 以下只用來比對這一頁有沒有變，不顯示
      mediaOf(s).length && `media ${mediaOf(s).join()}`,
      s.notes && `notes ${s.notes}`,
      [s.layout, s.align, s.valign, s.density].join(),
      s.looks && `looks ${JSON.stringify(s.looks)}`,
      (s.color || s.background) && `color ${s.color} ${s.background}`,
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
