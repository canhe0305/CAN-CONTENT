import { marks } from "../src/Compare";
import { groupPairs } from "../src/Import";
import { expect, test } from "vitest";
import type { Block } from "../src/api";
import { adoptSource, compareDecks, contentOf, DeckStore, detach, distillCard, halve, pickCard, repinSource, type Slide } from "../src/deck";
import { langOf, plainText, renderMarkdown } from "../src/render";
import { slideHtml } from "../src/slide";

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

test("store: lazy file, stable ids, 50-step undo, coalesced typing, canonical text", () => {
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
  for (let i = 0; i < 80; i++) s.update(a, { notes: String(i) });
  for (let i = 0; i < 100; i++) s.step("undo");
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
  const rows = compareDecks(
    json(page("s-003", "丙"), page("s-001", "甲改")),
    json(page("s-001", "甲"), page("s-002", "乙"), page("s-003", "丙")),
  );
  const first = (r: { text: string } | null) => r?.text.split("\n")[0] ?? null;
  expect(rows.map((r) => [first(r.left), first(r.right), r.same])).toEqual([
    ["丙", "丙", true],
    ["甲改", "甲", false],
    [null, "乙", false],
  ]);
});

test("compare marks only what differs", () => {
  expect(marks("使用 fast mode 讀取", "使用 slow mode 讀寫")).toEqual([
    [["使用 ", false], ["fast", true], [" mode 讀", false], ["取", true]],
    [["使用 ", false], ["slow", true], [" mode 讀", false], ["寫", true]],
  ]);
});

test("paragraphs similar to each other form one group", () => {
  const p = (n: number) => ({ file: `${n}`, text: `${n}`, id: [n, 0] as [number, number] });
  const groups = groupPairs([{ old: p(0), new: p(1) }, { old: p(1), new: p(2) }, { old: p(5), new: p(6) }]);
  expect(groups.map((g) => g.map((x) => x.file))).toEqual([["0", "1", "2"], ["5", "6"]]);
});
