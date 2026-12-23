import { isolateHistory, undo, undoDepth } from "@codemirror/commands";
import { Annotation, ChangeSet, Transaction } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import { edits, type Edit } from "../shared/edits";

/** 整理好的一段：at 是開始整理時的位置 */
export type Tidied = { at: number; before: string; after: string };

/** 字一樣、只有排法不同：逐字對齊，只改字與字之間的空隙。對不齊就是 null */
function gaps(before: string, after: string): Edit[] | null {
  const split = (s: string) => [...s.matchAll(/([\s#*\\\-•●■◆·‣➢–◦○□▪▫]*)([^\s#*\\\-•●■◆·‣➢–◦○□▪▫]|$)/gu)];
  const [a, b] = [split(before), split(after)];
  if (a.length !== b.length || a.some((m, i) => m[2] !== b[i][2])) return null;
  return a.flatMap((m, i) => {
    const [old, now] = [m[1], b[i][1]];
    if (old === now) return [];
    let end = 0;
    while (end < Math.min(old.length, now.length) && old.at(-1 - end) === now.at(-1 - end)) end++;
    return [{ from: m.index, to: m.index + old.length - end, insert: now.slice(0, now.length - end) }];
  });
}

const mine = Annotation.define<boolean>();
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 一邊寫一邊有人在整理。使用者動過的那一段不碰，正在看的那一行不動，
 * 其餘的行滑到新的位置；全部做完算一步，⌘Z 一次收回。
 */
export class Tidy {
  private doc;
  /** 開始時的位置 → 現在的位置 */
  private since: ChangeSet;
  /** 從現在回到沒整理過的樣子，使用者寫的都留著 */
  private back: ChangeSet;
  /** 使用者動過的地方，用開始時的位置記 */
  private touched: [number, number][] = [];
  private live = true;
  private depth = 0;
  count = 0;

  constructor(private view: EditorView) {
    this.doc = view.state.doc;
    this.since = this.back = ChangeSet.empty(this.doc.length);
  }

  /** 編輯器每次更新都告訴它 */
  heard(u: ViewUpdate) {
    for (const tr of u.transactions) {
      if (!tr.docChanged) continue;
      if (tr.annotation(mine)) this.back = tr.changes.invert(tr.startState.doc).compose(this.back);
      else {
        if (this.live) {
          const home = this.since.invertedDesc;
          tr.changes.iterChangedRanges((from, to) => this.touched.push([home.mapPos(from, -1), home.mapPos(to, 1)]));
        }
        this.back = this.back.map(tr.changes);
      }
      if (this.live) this.since = this.since.compose(tr.changes);
    }
    // 已經用 ⌘Z 收回了
    if (!this.live && undoDepth(u.state) < this.depth) this.back = ChangeSet.empty(u.state.doc.length);
  }

  /** 選字的時候不能動，等選好 */
  private async quiet() {
    while (this.view.composing) await new Promise((done) => setTimeout(done, 80));
  }

  async apply({ at, before, after }: Tidied) {
    await this.quiet();
    if (!this.live || this.doc.sliceString(at, at + before.length) !== before) return;
    const kept = this.groups((gaps(before, after) ?? edits(before, after)).map((e) => ({ ...e, from: e.from + at, to: e.to + at }))).filter(
      (g) => !this.touched.some(([from, to]) => from <= g.to && to >= g.from),
    );
    if (!kept.length) return;
    this.count += kept.length;
    const changes = kept.flatMap((g) => g.edits).map((e) => {
      const from = this.since.mapPos(e.from, 1);
      return { from, to: Math.max(from, this.since.mapPos(e.to, -1)), insert: e.insert };
    });
    this.slide(() => this.view.dispatch({ changes, annotations: [mine.of(true), Transaction.addToHistory.of(false)] }));
  }

  /** 空行之間的一塊才是能單獨動的單位 */
  private groups(list: Edit[]) {
    const { doc } = this;
    const out: { from: number; to: number; edits: Edit[] }[] = [];
    for (const e of list) {
      let [a, b] = [doc.lineAt(e.from), doc.lineAt(e.to)];
      while (a.number > 1 && a.text.trim()) a = doc.line(a.number - 1);
      while (b.number < doc.lines && b.text.trim()) b = doc.line(b.number + 1);
      const last = out.at(-1);
      // 只共用中間那條空行不算同一塊
      if (last && a.from < last.to) (last.to = Math.max(last.to, b.to)), last.edits.push(e);
      else out.push({ from: a.from, to: b.to, edits: [e] });
    }
    // 空行本身不屬於任何一塊：在隔壁寫字不影響這一塊
    return out.map((g) => {
      const [a, b] = [doc.lineAt(g.from), doc.lineAt(g.to)];
      return { ...g, from: a.text.trim() ? a.from : Math.min(a.to + 1, g.to), to: b.text.trim() ? b.to : Math.max(b.from - 1, g.from) };
    });
  }

  private slide(change: () => void) {
    const { view } = this;
    const { scrollDOM, contentDOM } = view;
    const measure = () => (view as unknown as { measure(): void }).measure();
    if (!scrollDOM.clientHeight) return change();
    const box = scrollDOM.getBoundingClientRect();
    const was = new Map([...contentDOM.children].map((el) => [el, el.getBoundingClientRect().top]));
    // 正在看的那一行：游標在畫面裡就是它，否則是畫面中間
    const head = view.state.selection.main.head;
    const caret = view.coordsAtPos(head);
    const seen = !!caret && caret.bottom > box.top && caret.top < box.bottom;
    const spot = scrollDOM.scrollTop < 8 && !view.hasFocus ? null : seen ? head : view.posAtCoords({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, false);
    const before = spot === null ? null : view.coordsAtPos(spot)?.top;
    const start = view.state;
    let moved = spot;
    const from = this.since;
    change();
    measure();
    if (spot !== null && before != null) {
      // 剛才那一步把它帶到哪裡
      moved = start.doc === view.state.doc ? spot : this.since.mapPos(from.invertedDesc.mapPos(spot, 1), 1);
      if (seen) moved = view.state.selection.main.head;
      const now = view.coordsAtPos(Math.min(moved, view.state.doc.length))?.top;
      if (now != null && Math.abs(now - before) > 0.5) {
        scrollDOM.scrollTop += now - before;
        measure();
      }
    }
    // 游標平常會滑過去；這裡是整頁在動，它要跟著字一起到
    const cursors = view.dom.querySelectorAll<HTMLElement>(".cm-cursor");
    for (const c of cursors) c.style.transition = "none";
    setTimeout(() => cursors.forEach((c) => (c.style.transition = "")), 120);
    if (calm()) return;
    for (const el of contentDOM.children) {
      const old = was.get(el);
      const by = old === undefined ? 0 : old - el.getBoundingClientRect().top;
      if (Math.abs(by) > 1 && Math.abs(by) < box.height) el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
  }

  /** 做完了：剛才零散的幾步合成一步，⌘Z 一次收回 */
  async finish() {
    await this.quiet();
    this.end();
  }
  /** 馬上結束。整理到一半按 ⌘Z 也走這裡，接著的撤銷就收回全部 */
  end() {
    if (!this.live) return;
    this.live = false;
    if (!this.count) return;
    const { view } = this;
    const { selection, doc } = view.state;
    const all = this.back.invert(doc);
    this.slide(() => {
      view.dispatch({ changes: this.back, annotations: [mine.of(true), Transaction.addToHistory.of(false)] });
      view.dispatch({ changes: all, selection, annotations: [mine.of(true), isolateHistory.of("full"), Transaction.userEvent.of("tidy")] });
    });
    this.depth = undoDepth(view.state);
  }
  get working() {
    return this.live;
  }

  /** 全部收回；之後寫的留著 */
  undo() {
    this.end();
    if (this.back.empty) return;
    if (undoDepth(this.view.state) === this.depth) undo(this.view);
    else this.view.dispatch({ changes: this.back, annotations: isolateHistory.of("full") });
    this.back = ChangeSet.empty(this.view.state.doc.length);
  }
}
