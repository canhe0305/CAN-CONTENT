import { emit, listen } from "@tauri-apps/api/event";
import { getAllWindows, getCurrentWindow } from "@tauri-apps/api/window";
import { api, type Wrote } from "../shared/api";
import type { Editor } from "../editor/editor";
import { Session } from "../shared/session";
import { dated, dayOf, MARK, markOf, today } from "../shared/today";
import { after, weave } from "../shared/weave";

/**
 * 這個視窗裡的 Daily。畫面關掉它也還在，所以沒存好的字不會跟著不見。
 * 讀和寫排成一列，一次一件；別處寫的一律以三方比對併進來，兩邊的字都留下。
 */
let text = "";
let editor: Editor | null = null;
let session: Session | null = null;
let starting: Promise<unknown> | null = null;
/** 這裡自動加上、還沒寫東西的日期，不算內容 */
let empty = "";
let cleared: string | null = null;
let fresh = false;
let clearing: Promise<unknown> | null = null;
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((f) => f());

const raw = () => editor?.text() ?? text;
/** 真正要存的內容 */
const bare = () => {
  const now = raw().trimEnd();
  return empty && now.endsWith(`\n${empty}`) ? `${now.slice(0, -empty.length).trimEnd()}\n` : raw();
};
/** 最後一個日期是哪一天 */
const lastDay = (t: string) => dayOf(t.split("\n").findLast((l) => MARK.test(l)) ?? "");
/** 換成 next，停在今天、可以接著寫的樣子 */
const show = (next: string, byUser = false) => {
  // 日期被清掉了，正在寫的還在：放到今天下面
  if (written(next) && !next.split("\n").some((l) => MARK.test(l))) next = after(dated("", today()), without(next));
  empty = lastDay(next) === today() ? "" : markOf(today());
  text = dated(next, today());
  if (!editor) return;
  if (byUser) editor.replace(text, true);
  else editor.absorb(text);
};
/** 標題和日期以外，真的寫了什麼 */
const written = (t: string) =>
  t
    .split("\n")
    .filter((l, i) => !(i === 0 && /^# /.test(l)) && !MARK.test(l))
    .join("\n")
    .trim();
const without = (t: string) => t.replace(/^# .*\n*/, "");
/** 磁碟讀不到時一直再試 */
let failed = "";
let retry = 0;
const read = () => {
  clearTimeout(retry);
  return (starting ??= api
    .daily()
    .then((d) => ((failed = ""), start(d)))
    .catch((e) => {
      failed = String(e);
      retry = window.setTimeout(() => void read(), 3000);
    })
    .finally(() => (starting = null))
    .then(tell));
};

const start = (d: { root: string; text: string; sha: string | null }) => {
  // 還沒讀到之前就先寫的
  const early = written(raw()) ? bare() : "";
  session = new Session(
    d.root,
    "main",
    { text: d.text, sha: d.sha },
    { text: bare, replace: (t) => show(t) },
    tell,
    () => {},
    { write: api.dailySave, merge: (base, theirs) => show(weave(base, bare(), theirs)) },
  );
  show(early ? after(d.text || "# Daily\n", without(early)) : d.text);
  if (early) session.edited();
  void listen<Wrote>("daily", ({ payload }) => void session!.sync(api.daily, payload.sha).catch(() => {}));
};

export const journal = {
  get error() {
    return session?.state === "error" ? session.error : failed;
  },
  get cleared() {
    return cleared !== null;
  },
  watch(f: () => void) {
    watchers.add(f);
    return () => void watchers.delete(f);
  },
  /** 畫面打開了：先給看得到的，再去問磁碟 */
  attach(e: Editor) {
    e.reset(text || dated("", today()));
    if (!text) empty = markOf(today());
    editor = e;
    if (session) show(bare());
    e.toEnd("end", false);
  },
  detach(e: Editor) {
    if (editor !== e) return;
    text = e.text();
    editor = null;
    void session?.flush();
  },
  edited() {
    fresh = false;
    if (session) session.edited();
  },
  /** 看看磁碟上有沒有新的；順便換到今天 */
  async refresh() {
    if (!session) return void (await read());
    if (lastDay(raw()) !== today() || (empty && empty !== markOf(today()) && raw().trimEnd().endsWith(`\n${empty}`))) {
      const end = editor?.trailing();
      show(bare());
      if (end) editor!.toEnd("end", false);
    }
    await session.sync(api.daily);
  },
  /** 丟進來的東西到的時候，畫面已經關了 */
  append(more: string) {
    show(after(bare(), more));
    session?.edited();
  },
  async clear() {
    if (!session || clearing) return;
    const old = bare();
    show("# Daily\n");
    editor?.toEnd("end");
    const before = [cleared, fresh] as const;
    [cleared, fresh] = [cleared === null ? old : after(cleared, without(old)), true];
    if (!written(cleared)) cleared = null;
    tell();
    const work = session.clear(old, api.dailyClear);
    clearing = work;
    const { was, failed } = await work;
    clearing = null;
    if (failed) {
      // 沒清成：全部放回來
      show(after(was, without(bare())));
      [cleared, fresh] = before;
    } else if (written(was) && cleared !== null) cleared = before[0] === null ? was : after(before[0], without(was));
    if (failed || session.state !== "saved" || written(bare())) session.edited();
    tell();
    if (failed) throw failed;
  },
  /** 清掉的放回來，之後寫的接在後面 */
  async restore() {
    // 還在清的話等它說完清掉了什麼，別處剛寫的也在裡面
    while (clearing) (await clearing, await null);
    if (cleared === null) return;
    show(after(cleared, without(bare())), true);
    cleared = null;
    session!.edited();
    tell();
  },
  /** 剛清空、還沒寫別的：⌘Z 就是收回 */
  get fresh() {
    return fresh && cleared !== null;
  },
  flush: async () => {
    if (!session && written(raw())) await read();
    return session ? session.flush() : !written(raw());
  },
  now: bare,
};

/** 結束之前，請其他視窗把 Daily 存好。有一個說存不進去就不結束；沒回應的等三秒 */
export async function everyoneSaved(): Promise<boolean> {
  const others = new Set((await getAllWindows()).map((w) => w.label).filter((l) => l !== getCurrentWindow().label));
  if (!others.size) return true;
  return new Promise((done) => {
    const end = (ok: boolean) => (clearTimeout(late), void off.then((f) => f()), done(ok));
    const late = setTimeout(() => end(true), 3000);
    const off = listen<{ from: string; ok: boolean }>("saved", ({ payload }) => {
      if (!payload.ok) return end(false);
      others.delete(payload.from);
      if (!others.size) end(true);
    });
    void off.then(() => emit("save-now"));
  });
}
/** 圓與 ⌥D 的紙：聽到要結束就存好並回答 */
export const answerSave = () => listen("save-now", async () => void emit("saved", { from: getCurrentWindow().label, ok: await journal.flush().catch(() => false) }));
