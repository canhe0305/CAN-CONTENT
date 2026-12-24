import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { pieces } from "../../shared/edits";
import { langOf } from "../../shared/render";
import type { Summoned } from "../plugin";
import { compose, hush, notesOn, plain, put, talk, type Reply, type Turn } from "./write";
import { say } from "./words";

/** 剛問的這一次。was 是問的時候的原文 */
type Said = Reply & { how: string; was: string; done: boolean; why: string };

/** 放得下幾行字、輸入框和按鈕的高度；空的地方比這還少，才會蓋到字 */
const ROOM = 240;
/** 超過這麼多字就排寬一點 */
const LONG = 160;

/** 貼著那一段下面的一格。問它就回答；請它改，先看改了哪裡，按了「換進去」正文才動 */
export function Ask({ editor, quiet, hold, replacing, notify, close }: Summoned) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [how, setHow] = useState("");
  const [said, setSaid] = useState<Said | null>(null);
  const earlier = useRef<Turn[]>([]);
  /** 使用者理它了：從這時起鍵盤在這裡，那一段也標出來 */
  const [mine, setMine] = useState(!quiet);
  const ours = useRef(mine);
  const claim = () => ((ours.current = true), setMine(true));
  const [{ caret, aim, blank, text }] = useState(() => {
    const caret = editor.caret();
    const aim = editor.aim();
    return { caret, aim, blank: !aim || aim.from === aim.to, text: editor.text() };
  });
  const busy = !!said && !said.done;
  const change = said?.kind === "change" && said.done && !said.why && said.text !== said.was;
  const spot = () => editor.askedAt() ?? aim;

  // 跟著字走；理它之後就算那一段捲走了，它也留在畫面裡
  const up = useRef<boolean | null>(null);
  const wide = useRef(false);
  const long = (said?.text.length ?? 0) > LONG;
  const lay = () => {
    const el = root.current;
    if (!el) return;
    const area = editor.scroller.getBoundingClientRect();
    const box = editor.boxOf(spot() ?? { from: 0, to: 0 });
    const floor = Math.min(innerHeight, area.bottom || innerHeight) - 10;
    if (box.top === null && box.bottom === null) return void (el.style.visibility = mine ? "" : "hidden");
    const [top, bottom] = [box.top ?? area.top, box.bottom ?? floor];
    up.current ??= floor - bottom < ROOM && top - area.top > floor - bottom;
    // 再長也只用字旁邊空著的地方，裡面自己捲：不蓋住那一段，按鈕也一定看得到
    const [above, below] = [top - 16 - area.top, floor - bottom - 8];
    // 內容長而這一邊不夠，就換到空的那一邊；只在變長的那一刻換一次
    if (long && !wide.current) {
      wide.current = true;
      if ((up.current ? above : below) < 360) up.current = above > below;
    }
    const room = up.current ? above : below;
    el.style.maxHeight = `${Math.max(ROOM, Math.min(room, 520))}px`;
    el.style.maxWidth = `${(area.width || innerWidth) - 16}px`;
    const { offsetWidth: w, offsetHeight: h } = el;
    const y = up.current ? top - h - 8 : bottom + 8;
    el.style.left = `${Math.max(area.left + 8, Math.min(box.left - 14, (area.right || innerWidth) - w - 8))}px`;
    el.style.top = `${mine ? Math.max(area.top + 8, Math.min(y, floor - h)) : y}px`;
    el.style.visibility = mine || (bottom > area.top && bottom < floor) ? "" : "hidden";
  };
  useLayoutEffect(lay);
  useEffect(() => {
    let frame = 0;
    const soon = () => void (frame ||= requestAnimationFrame(() => ((frame = 0), lay())));
    // 還沒理它就去打字或選別的，它自己收起來
    const off = editor.watch(() => (ours.current ? soon() : close()));
    editor.scroller.addEventListener("scroll", soon);
    addEventListener("resize", soon);
    return () => {
      cancelAnimationFrame(frame);
      off();
      editor.scroller.removeEventListener("scroll", soon);
      removeEventListener("resize", soon);
    };
  }, [mine]);

  useEffect(() => {
    if (quiet) return;
    claim();
    input.current!.focus({ preventScroll: true });
  }, [quiet]);
  useEffect(() => {
    if (mine && !blank && aim) editor.asked(editor.askedAt() ?? aim, busy);
  }, [mine, busy]);
  useEffect(() => hold(busy || change), [busy, change]);

  const over = useRef({ asked: false, writing: false });
  useLayoutEffect(() => () => {
    hold(false);
    if (root.current?.contains(document.activeElement) || document.activeElement === document.body) editor.focus();
    if (over.current.writing) return;
    hush();
    if (editor.askedAt()) editor.asked(null);
    // 沒問就收起來：游標回到原來的地方
    if (!over.current.asked && caret !== null && editor.text() === text) editor.putCaret(caret);
  }, []);

  // 問過了就留著，點正文也不收；要按 Esc 或「收起」
  const stay = !!said;
  useEffect(() => {
    const down = (e: Event) => void (stay || root.current?.contains(e.target as Node) || close());
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    addEventListener("pointerdown", down, true);
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener("pointerdown", down, true);
      removeEventListener("keydown", key, true);
    };
  }, [close, stay]);

  /** open：自己打的字，由它分辨是在問還是要改 */
  const go = (words: string, open: boolean) => {
    if (!words.trim() || busy) return;
    if (said?.done && said.text) earlier.current = [...earlier.current, { how: said.how, reply: said.text }].slice(-4);
    over.current.asked = true;
    claim();
    setHow("");
    const at = spot();
    // 鍵盤到這一格來，選取也放掉：接著打字才不會把那一段蓋掉
    input.current?.focus({ preventScroll: true });
    if (at && !blank) editor.asked(at, true), editor.putCaret(at.to);
    const mineNow: Said = { kind: null, text: "", how: words, was: at ? editor.slice(at) : "", done: false, why: "" };
    if (blank) {
      if (caret !== null) editor.putCaret(caret);
      const to = editor.aim(true);
      if (!to) return close();
      if (!open) return (over.current.writing = true), close(), void compose(to.from, words, { editor, notify });
      setSaid(mineNow);
      return void compose(to.from, words, { editor, notify }, {
        earlier: earlier.current,
        answer: (text) => setSaid({ ...mineNow, kind: "answer", text }),
        writing: () => ((over.current.writing = true), close()),
        done: (why) => setSaid((s) => s && { ...s, done: true, why }),
      });
    }
    if (!at || at.from === at.to) return close();
    setSaid(mineNow);
    talk(editor, at, words, open, earlier.current, (r) => setSaid({ ...mineNow, ...r })).then(
      (r) => r && setSaid({ ...mineNow, ...r, done: true, why: !r.text || (r.kind === "change" && r.text === mineNow.was) ? say.nothing : "" }),
      (e) => setSaid((s) => s && { ...s, done: true, why: String(e) === say.noModelYet ? say.noModelYet : say.stoppedBecause(String(e)) }),
    );
  };
  /** 在選取的那一段後面接著寫 */
  const goOn = () => {
    over.current = { asked: true, writing: true };
    if (caret !== null) editor.putCaret(caret);
    const to = editor.aim(true);
    editor.asked(null);
    close();
    if (to) void compose(to.from, say.goOn, { editor, notify });
  };
  const putting = useRef(false);
  const take = async () => {
    if (!said || putting.current) return;
    putting.current = true;
    const ok = await put(said.was, said.text, { editor, replacing, notify }).finally(() => (putting.current = false));
    if (ok) close(), editor.focus();
  };

  const shown = useMemo(() => (change ? pieces(plain(said.was), plain(said.text)) : null), [change, said?.text]);
  const notes = change ? notesOn(said.was, said.text) : "";
  const press = (name: string, act: () => void, main = false) => <button key={name} data-main={main || undefined} onMouseDown={(e) => e.preventDefault()} onClick={act}>{name}</button>;
  const hint = said ? say.more : blank ? say.writeIt : say.changeIt;
  return (
    <div ref={root} className="text-menu" data-kind="ask" data-long={long || undefined} role="dialog" aria-label={say.name} onKeyDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      {said && (
        <div className="ask-said" aria-live="polite" aria-busy={busy}>
          <small>{said.how}</small>
          {change ? (
            <p lang={langOf(said.text)}>{shown?.some((p) => p.kind !== "same") ? shown.map((p, i) => (p.kind === "gone" ? <del key={i}>{p.text}</del> : p.kind === "new" ? <ins key={i}>{p.text}</ins> : p.text)) : plain(said.text)}</p>
          ) : said.text ? <p lang={langOf(said.text)}>{plain(said.text)}</p> : busy && <p className="ask-wait">{say.thinking}</p>}
        </div>
      )}
      {said && (said.why || notes) && <small className="ask-note">{said.why || notes}</small>}
      {change && <div className="ask-row">{press(say.take, () => void take(), true)}{press(say.leave, close)}</div>}
      <input
        ref={input}
        aria-label={hint}
        placeholder={hint}
        value={how}
        onFocus={claim}
        onChange={(e) => setHow(e.target.value)}
        onKeyDown={(e) => {
          // 選字時的 Enter 是輸入法的
          if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          if (how.trim()) go(how, true);
          else if (change) void take();
        }}
      />
      {!said && (
        <div className="ask-row">
          {!blank && press(say.explain, () => go(say.explain, true))}
          {!blank && [say.smooth, say.shorter, say.longer].map((w) => press(w, () => go(w, false)))}
          {blank ? press(say.goOn, () => go(say.goOn, false)) : caret !== null && press(say.goOn, goOn)}
        </div>
      )}
      {said && !change && !busy && <div className="ask-row">{press(say.shut, close)}</div>}
    </div>
  );
}
