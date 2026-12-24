// @vitest-environment jsdom
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { beforeEach, expect, test, vi } from "vitest";

type Sent = { open: boolean; earlier: { how: string; reply: string }[]; text: string; how: string; title: string; outline: string; above: string; below: string };
let sent: Sent[] = [];
/** 假的模型：一塊一塊給，中間可以插事情 */
let reply: (words: (s: string) => void, ask: Sent) => Promise<unknown> = async () => {};
/** 最後幾塊比「寫完了」還晚到 */
let late = 0;
const ask = async (_: unknown, ask: Sent, words: (s: string) => void) => {
  sent.push(ask);
  let all = "";
  let n = 0;
  await reply((s) => ((all += s), late && ++n >= late ? void setTimeout(() => words(s), 30) : words(s)), ask);
  return all;
};
vi.mock("../src/shared/api", () => ({ api: { agentStop: async () => {}, agentWrite: (...a: Parameters<typeof ask>) => ask(...a) } }));
const { Editor } = await import("../src/editor/editor");
const { bare, compose, keepPictures, notesOn, numbers, plain, put, talk, told } = await import("../src/plugins/agent/write");
const { pieces } = await import("../src/shared/edits");
type Job = Parameters<typeof put>[2];
/** 請它改，然後按「換進去」 */
async function rewrite(at: { from: number; to: number }, how: string, job: Job) {
  const was = job.editor.slice(at);
  job.editor.asked(at, true);
  const r = await talk(job.editor, at, how, false, [], () => {}).catch((e) => job.notify(String(e)));
  if (r?.text) await put(was, r.text, job);
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
beforeEach(() => {
  sent = [];
  late = 0;
  localStorage.setItem("agent", JSON.stringify({ on: true, maker: "deepseek", models: { deepseek: "m" } }));
});

const TEXT = "# 報告\n\n## 一\n\n前一段。\n\n今年完成了 **684,791** 字，還有 120 張圖。\n\n後一段。\n";
const PART = "今年完成了 **684,791** 字，還有 120 張圖。";
function open(text = TEXT) {
  const host = document.body.appendChild(document.createElement("div"));
  const editor = new Editor(host, { edited() {}, asset: () => null, open() {}, paste: async () => null });
  editor.reset(text);
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  const told: { text: string; undo?: () => void; lasting?: boolean }[] = [];
  let kept = 0;
  const job = { editor, replacing: async () => void kept++, notify: (t: string, undo?: () => void, lasting?: boolean) => void told.push({ text: t, undo, lasting }) };
  const undo = () => runScopeHandlers(view, new KeyboardEvent("keydown", { key: "z", keyCode: 90, ctrlKey: true, metaKey: /Mac/.test(navigator.platform) } as KeyboardEventInit), "editor");
  const at = (s: string) => ({ from: text.indexOf(s), to: text.indexOf(s) + s.length });
  return { editor, view, job, told, undo, at, kept: () => kept, last: () => told.at(-1)! };
}
const says = (...parts: string[]) => async (words: (s: string) => void) => {
  for (const p of parts) (words(p), await tick());
};

test("only the passage changes, the text around it goes along, and one undo takes it back", async () => {
  const f = open();
  reply = says("今年寫完 **684,791** 字，", "配了 120 張圖。");
  await rewrite(f.at(PART), "改順", f.job);
  expect(f.editor.text()).toBe(TEXT.replace(PART, "今年寫完 **684,791** 字，配了 120 張圖。"));
  expect(sent[0]).toMatchObject({ text: PART, how: "改順", title: "報告", outline: "## 一" });
  expect([sent[0].above.includes("前一段"), sent[0].below.trim(), f.kept()]).toEqual([true, "後一段。", 1]);
  expect([f.last().text, !!f.last().undo]).toEqual(["改好了", true]);
  f.undo();
  expect(f.editor.text()).toBe(TEXT);
});

test("nothing is replaced when the answer breaks off, is empty, or the old text can't be kept", async () => {
  const f = open();
  reply = async (words) => {
    words("今年");
    throw "寫到一半斷線了";
  };
  await rewrite(f.at(PART), "改順", f.job);
  expect([f.editor.text(), f.kept(), f.last().text]).toEqual([TEXT, 0, "寫到一半斷線了"]);
  reply = says(" \n");
  await rewrite(f.at(PART), "改順", f.job);
  expect([f.editor.text(), f.kept()]).toEqual([TEXT, 0]);
  reply = says("別的");
  await rewrite(f.at(PART), "改順", { ...f.job, replacing: async () => Promise.reject("磁碟滿了") });
  expect([f.editor.text(), f.last().text]).toEqual([TEXT, "磁碟滿了"]);
});

test("a passage you touch while it works is left alone; writing elsewhere is not in the way", async () => {
  const f = open();
  reply = async (words) => {
    f.view.dispatch({ changes: { from: TEXT.indexOf("後一段"), insert: "我寫的" }, userEvent: "input.type" });
    words("換掉。");
  };
  await rewrite(f.at(PART), "改順", f.job);
  expect(f.editor.text()).toBe(TEXT.replace(PART, "換掉。").replace("後一段", "我寫的後一段"));
  f.undo();
  expect(f.editor.text()).toBe(TEXT.replace("後一段", "我寫的後一段"));
  const g = open();
  reply = async (words) => {
    g.view.dispatch({ changes: { from: TEXT.indexOf("今年") + 2, insert: "啊" }, userEvent: "input.type" });
    words("換掉。");
  };
  await rewrite(g.at(PART), "改順", g.job);
  expect([g.editor.text(), g.last().text]).toEqual([TEXT.replace("今年", "今年啊"), "你剛才也改了這一段，所以沒有動"]);
});

test("changed numbers, lost links and lost pictures are never silent", async () => {
  const was = "有 684,791 字與 [說明](https://a.b)。\n\n![圖](_assets/a.png)";
  const f = open(`# 名\n\n${was}\n`);
  reply = says("```markdown\n有 68 萬字與說明。\n```");
  await rewrite(f.at(was), "縮短", f.job);
  expect(f.editor.text()).toBe("# 名\n\n有 68 萬字與說明。\n\n![圖](_assets/a.png)\n");
  expect(notesOn(was, "有 68 萬字與說明。\n\n![圖](_assets/a.png)")).toBe("少了 684791 · 多了 68 · 少了 1 個連結");
  expect(numbers("1. 有 1,200 張，30%，v2.5 ![3](4.png)")).toEqual(["1200", "30%", "2.5"]);
  expect(keepPictures("![a](1.png) ![a](1.png)", "![a](1.png)")).toBe("![a](1.png)\n\n![a](1.png)");
  expect(bare("```js\nx\n```", "```js\ny\n```")).toBe("```js\nx\n```");
});

test("new words grow at the cursor as their own paragraph, and the cursor ends up after them", async () => {
  const text = "# 名\n\n第一段。\n\n\n\n第二段 2026。\n";
  const f = open(text);
  const at = text.indexOf("第一段。") + 6;
  f.editor.putCaret(at);
  let halfway = "";
  reply = async (words) => {
    words("\n新的");
    await tick(90);
    halfway = f.editor.text();
    words("一段。\n\n還有 2031 年。 \n");
  };
  await compose(at, "接著寫", f.job);
  expect(halfway).toContain("第一段。\n\n新的");
  expect(f.editor.text()).toBe("# 名\n\n第一段。\n\n新的一段。\n\n還有 2031 年。\n\n第二段 2026。\n");
  expect(f.editor.text().slice(0, f.editor.caret()!).endsWith("2031 年。")).toBe(true);
  expect([f.last().text, sent[0].text]).toEqual(["文件裡沒有 2031，請核對", ""]);
  f.undo();
  expect(f.editor.text()).toBe(text);
  // 接在一段後面
  const g = open("甲。\n乙。");
  reply = says("丙。");
  await compose(5, "接著寫", g.job);
  expect(g.editor.text()).toBe("甲。\n乙。\n\n丙。");
});

test("Esc keeps what is written so far; typing there stops it too", async () => {
  const f = open("甲。\n\n");
  reply = async (words) => {
    words("寫了一半");
    await tick(90);
    dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    words("，後面的");
    await tick(90);
  };
  await compose(4, "接著寫", f.job);
  expect(f.editor.text()).toBe("甲。\n\n寫了一半");
});

test("asking again drops the first one, and going to another document drops both", async () => {
  const f = open();
  let first = (_: string) => {};
  let done = () => {};
  reply = (words) => ((first = words), new Promise((r) => (done = r)));
  const a = rewrite(f.at("前一段。"), "改順", f.job);
  reply = says("後面改了。");
  await rewrite(f.at("後一段。"), "改順", f.job);
  (first("前面改了。"), done());
  await a;
  expect(f.editor.text()).toBe(TEXT.replace("後一段。", "後面改了。"));
  reply = async (words) => {
    f.editor.untidy();
    f.editor.reset("別的文件");
    words("改");
  };
  await rewrite({ from: 0, to: 4 }, "改順", f.job);
  expect(f.editor.text()).toBe("別的文件");
});

test("what is aimed at: whole marks, whole lines, the paragraph under the cursor, or an empty line", () => {
  const f = open();
  const pick = (a: string, b = a) => {
    const from = TEXT.indexOf(a);
    f.view.dispatch({ selection: { anchor: from, head: TEXT.indexOf(b, from) + b.length } });
    return f.editor.slice(f.editor.aim()!);
  };
  expect(pick("684,791")).toBe("**684,791**");
  expect(pick("完成了")).toBe("完成了");
  expect(pick("一段。", "今年")).toBe(`前一段。\n\n${PART}`);
  f.view.dispatch({ selection: { anchor: 0, head: TEXT.length } });
  expect(f.editor.slice(f.editor.aim()!).startsWith("## 一")).toBe(true);
  f.editor.putCaret(TEXT.indexOf("今年") + 1);
  expect([f.editor.slice(f.editor.aim()!), f.editor.selected()]).toEqual([PART, PART]);
  f.editor.putCaret(TEXT.indexOf("今年") - 1);
  const blank = f.editor.aim()!;
  expect(blank.from).toBe(blank.to);
});

test("the last words may arrive after the end; none of them is lost or doubled", async () => {
  late = 2;
  reply = says("開頭，", "中間，", "結尾。");
  const f = open();
  await rewrite(f.at(PART), "改順", f.job);
  await tick(60);
  expect(f.editor.text()).toBe(TEXT.replace(PART, "開頭，中間，結尾。"));
  const g = open("甲。\n\n");
  await compose(4, "接著寫", g.job);
  await tick(60);
  expect(g.editor.text()).toBe("甲。\n\n開頭，中間，結尾。");
});

test("a question is only answered; nothing happens to the text until you accept a change", async () => {
  const f = open();
  const at = f.at(PART);
  const seen: string[] = [];
  reply = says("ANS", "WER\n這是", "你今年的字數。");
  const a = await talk(f.editor, at, "這是啥", true, [], (r) => seen.push(`${r.kind}:${r.text}`));
  expect([a, seen, sent[0].open, f.editor.text(), f.kept()]).toEqual([{ kind: "answer", text: "這是你今年的字數。" }, ["null:", "answer:這是", "answer:這是你今年的字數。"], true, TEXT, 0]);
  reply = says("CHANGE\n**684,791** 字。");
  const b = await talk(f.editor, at, "縮短", true, [{ how: "這是啥", reply: a!.text }], () => {});
  expect([b, sent[1].earlier.length, f.editor.text()]).toEqual([{ kind: "change", text: "**684,791** 字。" }, 1, TEXT]);
  // 決定之前別處寫了字，換的還是那一段
  f.editor.asked(at);
  f.view.dispatch({ changes: { from: TEXT.indexOf("前一段"), insert: "加一句。" }, userEvent: "input.type" });
  expect(await put(PART, b!.text, f.job)).toBe(true);
  expect([f.editor.text(), f.kept()]).toEqual([TEXT.replace(PART, "**684,791** 字。").replace("前一段", "加一句。前一段"), 1]);
  f.undo();
  expect(f.editor.text()).toBe(TEXT.replace("前一段", "加一句。前一段"));
  // 那一段自己改過了，就不換
  f.editor.asked(f.editor.askedAt() ?? at);
  expect([await put("別的字", "x", f.job), f.last().text]).toEqual([false, "你剛才也改了這一段，所以沒有動"]);
});

test("when it doesn't say which it is, it counts as an answer", () => {
  const kinds = ["ANSWER\n是", "**CHANGE**\n**粗**", "Change:\n新", "這是一張表", "Change is hard.", "ANSWER: 是", "CHANGE"].map((s) => told(s, true));
  expect(kinds).toEqual([{ kind: "answer", text: "是" }, { kind: "change", text: "**粗**" }, { kind: "change", text: "新" }, { kind: "answer", text: "這是一張表" }, { kind: "answer", text: "Change is hard." }, { kind: "answer", text: "是" }, { kind: "change", text: "" }]);
  expect(["", "AN", "CHANG", "\n"].map((s) => told(s).kind)).toEqual([null, null, null, null]);
});

test("asking at an empty line: an answer stays out of the text, a request is written there", async () => {
  const f = open("甲。\n\n");
  const got: string[] = [];
  const asked = { earlier: [], answer: (t: string) => got.push(t), writing: () => got.push("writing"), done: (w: string) => got.push(`done${w}`) };
  reply = says("ANSWER\n", "一份報告。");
  await compose(4, "這是啥", f.job, asked);
  expect([f.editor.text(), got.at(-2), got.at(-1), f.told]).toEqual(["甲。\n\n", "一份報告。", "done", []]);
  got.length = 0;
  reply = says("CHANGE\n乙", "丙。");
  await compose(4, "寫一句", f.job, asked);
  expect([f.editor.text(), got]).toEqual(["甲。\n\n乙丙。", ["writing"]]);
});

test("what changed is shown in words, without marks and without confetti", () => {
  const show = (a: string, b: string) => pieces(a, b)!.map((p) => (p.kind === "same" ? p.text : `${p.kind === "gone" ? "-" : "+"}[${p.text}]`)).join("");
  expect(show("主要承担展览工作。", "主要负责展览工作。")).toBe("主要-[承担]+[负责]展览工作。");
  expect(show("the old plan costs 1,200", "the new plan costs 1,300")).toBe("the -[old]+[new] plan costs -[1,200]+[1,300]");
  for (const [a, b] of [["甲乙丙丁戊", "丙甲丁己"], ["", "新"], ["舊", ""], ["一樣", "一樣"]]) {
    const all = pieces(a, b)!;
    expect([all.filter((p) => p.kind !== "new").map((p) => p.text).join(""), all.filter((p) => p.kind !== "gone").map((p) => p.text).join("")]).toEqual([a, b]);
  }
  expect(plain("## 標題\n\n**粗** 與 [連結](https://a.b)\n\n| 欄 | 值 |\n|---|---|\n| 甲 | 1 |\n\n- 項")).toBe("標題\n\n粗 與 連結\n\n欄　值\n甲　1\n\n• 項");
});
