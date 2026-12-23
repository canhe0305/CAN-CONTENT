import type { Token, Tokens } from "marked";
import type { Analysis, Block, Comparison, Passage } from "./api";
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
};
export type Deck = { schema_version: 1; title: string; aspect: "16:9"; slides: Slide[] };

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
      } as Slide;
    });
  return { ...raw, slides };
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
    this.deck = { ...(this.deck ?? { schema_version: 1, title: this.name(), aspect: "16:9" }), slides };
    this.edited();
  }

  step(direction: "undo" | "redo") {
    const [from, to] = direction === "undo" ? [this.past, this.future] : [this.future, this.past];
    if (!from.length) return;
    const empty = this.deck && { ...this.deck, slides: [] };
    to.push(this.deck);
    // 檔案已經存在，撤銷到最初時寫回空清單，而不是讓檔案停在舊內容
    this.deck = from.pop() ?? empty;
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
      this.slides.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      key && `${id}:${key}`,
    );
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
    const second = { ...slide, ...b, id: nextId(this.slides.map((s) => s.id)) };
    this.commit(this.slides.flatMap((s) => (s.id === id ? [{ ...s, ...a }, second] : [s])));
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

/** 兩份投影清單逐頁對照。以頁的 id 配對，因此調過順序仍對得上。 */
/** 只供顯示的頁面清單 */
export const slidesIn = (json: string): Slide[] => (json ? parse(json).slides : []);

export function compareDecks(now: string, then: string): Comparison {
  const [a, b] = [now, then].map(slidesIn);
  const show = (s: Slide): Passage => ({
    text: [
      s.title,
      plainText(contentOf(s)),
      mediaOf(s).length && `圖片：${mediaOf(s).join("、")}`,
      s.notes && `備註：${s.notes}`,
      `${LAYOUT_NAME[s.layout]}，水平${ALIGN_NAME[s.align]}，垂直${VALIGN_NAME[s.valign]}，字號${s.density === "auto" ? "自動" : s.density}`,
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
