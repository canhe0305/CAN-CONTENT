// @vitest-environment jsdom
import { expect, test } from "vitest";
import type { Block } from "../src/shared/api";
import { setUndoSteps } from "../src/shared/writing";
import { adoptSource, compareDecks, contentOf, DeckStore, detach, distillCard, gather, halve, inject, movePiece, pickCard, placesOf, repinSource, type Slide } from "../src/slides/deck";
import { langOf, plainText, renderMarkdown } from "../src/shared/render";
import { slideHtml } from "../src/slides/slide";

const asset = (h: string) => `x:${h}`;
const block = (source: string, block_type: Block["block_type"] = "paragraph", hash = "h1"): Block => ({
  source, block_type, hash, heading_path: ["A", "B"], ordinal: 0, start_line: 1, end_line: 1,
});
const make = (card: Partial<Slide>) => {
  const s = new DeckStore(() => "p", () => {});
  s.insert([card]);
  return s.slides[0];
};
const TABLE = "|a|\n|-|\n|1|\n|2|\n|3|\n|4|";

test("table and code slices, and halving them", () => {
  const t = make(pickCard(block(TABLE, "table")));
  t.source!.slice = { rows: "2-3" };
  expect(contentOf(t)).toBe("|a|\n|-|\n|2|\n|3|");
  t.source!.slice = undefined;
  expect(halve(t)!.map((h) => h.source!.slice)).toEqual([{ rows: "1-2" }, { rows: "3-4" }]);
  const c = make(pickCard(block("```rs\na\nb\nc\n```", "code")));
  c.source!.slice = { lines: "2-9" };
  expect(contentOf(c)).toBe("```rs\nb\nc\n```");
});

test("halving a body keeps every item", () => {
  const h = halve(make({ body: "- a\n- b\n  - b1\n- c" }))!;
  expect(h.map((x) => x.body)).toEqual(["- a\n- b\n  - b1", "- c"]);
  expect(halve(make({ body: "one" }))).toBeNull();
});

test("adopting new source never touches handwritten body or edited notes", () => {
  const next = block("new", "paragraph", "h2");
  const d = { ...make(distillCard(block("old"))), body: "mine" };
  expect(adoptSource(d, next)).toMatchObject({ snapshot: "new", notes: "new" });
  expect(adoptSource(d, next)).not.toHaveProperty("body");
  expect(adoptSource({ ...d, notes: "edited" }, next)).not.toHaveProperty("notes");
  const p = make(pickCard(block("old")));
  expect(contentOf({ ...p, ...repinSource(p, next) })).toBe("old");
  expect(repinSource(p, next).source!.hash).toBe("h2");
  expect(detach(p)).toMatchObject({ mode: "standalone", body: "old", source: undefined });
});

test("store: lazy file, stable ids, undo, coalesced typing, canonical text", () => {
  const s = new DeckStore(() => "p", () => {});
  expect(s.text()).toBe("");
  const a = s.insert([{ title: "a" }]);
  const b = s.insert([{ title: "b" }]);
  expect([a, b]).toEqual(["s-001", "s-002"]);
  s.update(a, { title: "ax" }, "title");
  s.update(a, { title: "axy" }, "title");
  s.step("undo");
  expect(s.slides[0].title).toBe("a");
  s.step("redo");
  expect(s.slides[0].title).toBe("axy");
  s.move(b, 0);
  expect(s.slides.map((x) => x.id)).toEqual([b, a]);
  setUndoSteps("100");
  for (let i = 0; i < 130; i++) s.update(a, { notes: String(i) });
  for (let i = 0; i < 150; i++) s.step("undo");
  localStorage.clear();
  expect(s.slides.find((x) => x.id === a)!.notes).toBe("29");
  const keys = Object.keys(JSON.parse(s.text()));
  expect(keys).toEqual([...keys].sort());
});

test("tolerates sloppy external json and keeps unknown fields", () => {
  const s = new DeckStore(() => "p", () => {});
  s.replace(JSON.stringify({ schema_version: 1, x: 1, slides: [null, { id: "s-001", layout: "??", title: 5, extra: true }, { id: "s-001" }] }));
  expect(s.slides.map((x) => x.id)).toEqual(["s-001", "s-002"]);
  expect(s.slides[0]).toMatchObject({ layout: "text", title: "", extra: true });
  expect(JSON.parse(s.text()).x).toBe(1);
});

test("grid keeps overflow content; nothing executes", () => {
  const g = make({ layout: "grid", body: "- a\n- b\n- c\n- d\n- e" });
  const html = slideHtml(g, asset);
  expect(html.match(/class="cell"/g)).toHaveLength(4);
  for (const t of "abcde") expect(html).toContain(`<p>${t}</p>`);
  const evil = renderMarkdown('<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) ![q"](a"b.png)\n\n`<b>`', asset);
  expect(evil).not.toMatch(/<img src=x|href="javascript|a"b|<b>/);
  expect(renderMarkdown("a &amp; b & c", asset)).toBe("<p>a &amp; b &amp; c</p>");
});

test("plain text summaries carry no markup", () => {
  expect(plainText("a **b** [c](d) `e`")).toBe("a b c e");
  expect(plainText("- x\n- [ ] y")).toBe("x  y");
  expect(plainText("|a|b|\n|-|-|\n|1|2|")).toBe("a  b  1  2");
});

test("language detection picks the matching glyph set", () => {
  expect(langOf("這是繁體中文，說明設計。")).toBe("zh-Hant");
  expect(langOf("这是简体中文，说明设计。")).toBe("zh-Hans");
});

test("versions of a deck line up by page, not by position", () => {
  const page = (id: string, title: string) => ({ id, title });
  const json = (...slides: object[]) => JSON.stringify({ schema_version: 1, slides });
  const c = compareDecks(
    json(page("s-003", "丙"), page("s-001", "甲改")),
    json(page("s-001", "甲"), page("s-002", "乙"), page("s-003", "丙")),
  );
  expect(c.right.map((r) => [r.text.split("\n")[0], r.link, r.same, r.moved])).toEqual([
    ["甲", 1, false, false],
    ["乙", null, false, false],
    ["丙", 0, true, true],
  ]);
});

test("content is added to the current page instead of piling up new ones", () => {
  const blank = { ...make({}), title: "", body: "", mode: "standalone" } as Slide;
  const a = block("第一段", "paragraph", "ha");
  const b = block("- 甲\n- 乙", "list", "hb");
  const holds = (s: Slide, b: Block) => placesOf([b], [s], [])[0].page === 0;
  const one = { ...blank, ...inject(blank, a) } as Slide;
  expect([one.mode, contentOf(one), holds(one, a), holds(one, b)]).toEqual(["pick", "第一段", true, false]);
  const two = { ...one, ...inject(one, b) } as Slide;
  expect([two.mode, contentOf(two), two.source?.hash]).toEqual(["distill", "第一段\n\n- 甲\n- 乙", "ha"]);
  expect(holds(two, a) && holds(two, b)).toBe(true);
  const image = block("![](_assets/a.png)", "image", "hc");
  const three = { ...two, ...inject(two, image) } as Slide;
  expect([three.layout, three.media, holds(three, image)]).toEqual(["split", "_assets/a.png", true]);
});

const text = (...all: string[]): Block[] =>
  all.map((source, i) => ({ ...block(source, source[0] === "#" ? "heading" : source.startsWith("![") ? "image" : "paragraph", `h${source}`), heading_path: [], ordinal: i, start_line: i * 2 + 1, end_line: i * 2 + 1 }));
const page = (s: Partial<Slide>): Slide => ({ ...make({}), id: "s", ...s });
const pagesOf = (blocks: Block[], ...slides: Slide[]) => placesOf(blocks, slides, []).map((p) => p.page);

test("only the passage that was put in is linked, not the same words elsewhere", () => {
  const blocks = text("# 作品", "# yang.com", "介紹", "yang.com", "Link: yang.com/works", "yang.com");
  // 舊檔案：沒有記錄取自哪裡
  const old = page({ ...pickCard(blocks[0]), mode: "distill", body: "**yang.com**" });
  expect(pagesOf(blocks, old)).toEqual([0, 0, -1, -1, -1, -1]);
  // 同樣的字出現兩次，放進去的是後面那一個
  const last = page({ ...pickCard(blocks[2]) });
  expect(pagesOf(blocks, { ...last, ...inject(last, blocks[5]) })).toEqual([-1, -1, 0, -1, -1, 0]);
});

test("a passage stays linked when its words are changed on the page, until it is removed", () => {
  const blocks = text("甲", "乙", "丙");
  const store = new DeckStore(() => "p", () => {});
  const id = store.insert([gather(blocks)]);
  const now = () => store.slides[0];
  expect([contentOf(now()), now().parts!.length]).toEqual(["甲\n\n乙\n\n丙", 2]);
  store.update(id, { body: "甲\n\n乙改過 \n\n丙" });
  store.update(id, { body: "甲\n\n乙改過 了\n\n丙" });
  expect(pagesOf(blocks, now())).toEqual([0, 0, 0]);
  store.replace(store.text());
  expect(pagesOf(blocks, now())).toEqual([0, 0, 0]);
  store.update(id, { body: "甲\n\n丙" });
  expect(pagesOf(blocks, now())).toEqual([0, -1, 0]);
  expect(now().parts).toHaveLength(1);
});

test("several passages become one page: the first heading leads, the rest follow in order", () => {
  const [a, title, b, pic, pic2] = text("前言", "# 題", "內容", "![](a.png)", "![](b.png)");
  expect(gather([a, title, b])).toMatchObject({ title: "題", layout: "text", body: "前言\n\n內容" });
  expect(gather([title, pic, b])).toMatchObject({ title: "題", layout: "split", media: "a.png", body: "內容" });
  expect(gather([pic, pic2])).toMatchObject({ layout: "grid", media: ["a.png", "b.png"] });
  expect(gather(text("# 大", "# 小"))).toMatchObject({ title: "大", layout: "cover", body: "**小**" });
});

test("finding where thousands of passages went stays instant", () => {
  const blocks = text(...Array.from({ length: 3000 }, (_, i) => (i % 20 ? `第 ${i} 段，` + "內容".repeat(40) : `## 第 ${i} 節`)));
  const slides = Array.from({ length: 120 }, (_, i) => page({ id: `s${i}`, title: "頁", body: `${blocks[i * 9 + 1].source}\n\n自己寫的`, notes: "備註" }));
  const start = performance.now();
  const got = placesOf(blocks, slides, []);
  expect(performance.now() - start).toBeLessThan(300);
  expect(got.filter((p) => p.page >= 0).length).toBeGreaterThan(100);
});

test("a piece moves within its page, taking its look and its link with it", () => {
  const store = new DeckStore(() => "", () => {});
  const id = store.insert([{ mode: "standalone", body: "甲\n\n乙\n\n丙", looks: { body: [{ size: 30 }] }, parts: [{ source: { hash: "h" } as never, snapshot: "甲", at: "body", as: "甲" }] }]);
  const now = () => store.slides.find((s) => s.id === id)!;
  store.update(id, movePiece(now(), 0, 3)!);
  expect(contentOf(now())).toBe("乙\n\n丙\n\n甲");
  expect(now().looks).toEqual({ body: [null, null, { size: 30 }] });
  expect(now().parts?.[0].as).toBe("甲");
  store.step("undo");
  expect(contentOf(now())).toBe("甲\n\n乙\n\n丙");
  expect(movePiece(now(), 1, 1)).toBeNull();
  expect(movePiece(now(), 1, 2)).toBeNull();
  store.update(id, { body: "1. 甲\n2. 乙\n3. 丙", looks: undefined, parts: [{ source: { hash: "h" } as never, snapshot: "", at: "body", as: "1. 甲\n2. 乙\n3. 丙" }] });
  store.update(id, movePiece(now(), 2, 0)!);
  expect(contentOf(now())).toBe("1. 丙\n2. 甲\n3. 乙");
  expect(now().parts?.[0].as).toBe("1. 丙\n2. 甲\n3. 乙");
  // 搬開之後兩張清單會黏成一張
  expect(movePiece({ ...now(), body: "- 甲\n\n中間\n\n- 乙" }, 1, 0)).toBeNull();
});
