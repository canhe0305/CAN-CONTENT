import { useEffect, useMemo, useRef, useState } from "react";
import { api, assetUrl, type Day } from "./api";
import { useDrag } from "./drag";
import type { Editor } from "./editor";
import { useGrowing } from "./grow";
import { Round } from "./Mini";
import { plainText, renderMarkdown, tokenize } from "./render";
import { today, useToday, type Keep } from "./today";

type Props = Keep & {
  editor: Editor;
  /** 正在寫的就是這一天，不必在旁邊再放一次 */
  except: string | null;
  revision: number;
  open: (day: string) => void;
  round: () => void;
  fail: (e: unknown) => void;
};
type Held = { day: string; text: string };

const WEEK = "日一二三四五六";
function named(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  const at = new Date(y, m - 1, d);
  const ago = Math.round((new Date(new Date().toDateString()).getTime() - at.getTime()) / 864e5);
  const date = `${y === new Date().getFullYear() ? "" : `${y} 年 `}${m} 月 ${d} 日`;
  return [ago === 0 ? "今天" : ago === 1 ? "昨天" : date, ago === 0 || ago === 1 ? date : `星期${WEEK[at.getDay()]}`];
}

/** 正文旁邊的 Daily：丟進來、貼上或寫一筆就收進今天；拖進正文就是抄一份過去，Daily 裡的不動 */
export function Days({ editor, except, revision, open, round, add, back, fail }: Props) {
  const [days, setDays] = useState<Day[] | null>(null);
  const mark = useRef<HTMLDivElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const { draft, busy, problem, last, over, undo, catches, field } = useToday({ add, back });
  // 正在寫的就是今天，直接寫在正文就好
  const writing = except === today();
  useEffect(() => {
    const load = () => void api.dailyDays().then(setDays, fail);
    load();
    addEventListener("focus", load);
    return () => removeEventListener("focus", load);
  }, [fail, revision, last]);
  // 剛收進來的要看得見
  const fresh = useRef(false);
  useEffect(() => void (last && (fresh.current = true)), [last]);
  useEffect(() => {
    if (!fresh.current) return;
    fresh.current = false;
    [...(shelf.current?.querySelectorAll("section:first-child .passage") ?? [])].at(-1)?.scrollIntoView({ block: "nearest" });
  }, [days]);

  const put = async ({ day, text }: Held, line: number) => {
    const doc = editor.text();
    for (const path of new Set(text.match(/_assets\/[^)\s"'<>]+/g))) text = text.replaceAll(path, await api.dailyUse(day, path));
    // 存圖片的時候正文又變了，就放到游標那裡
    editor.insert(editor.text() === doc ? line : editor.here(), text);
  };
  const grab = useDrag<Held>({
    pane: () => editor.scroller,
    spot: (e, y) => {
      const at = e?.closest(".editor") ? editor.gap(y) : null;
      const el = mark.current!;
      el.hidden = !at;
      if (at) Object.assign(el.style, { left: `${at.left}px`, width: `${at.width}px`, top: `${at.y}px` });
      return at && at.line;
    },
    over: (what) => what || (mark.current!.hidden = true),
    drop: (what, at) => typeof at === "number" && void put(what, at).catch(fail),
  });

  const list = days?.filter((d) => d.day !== except) ?? [];
  const shown = useGrowing(list.length, 12);
  return (
    <aside className="beside days" aria-label="Daily" tabIndex={-1} data-over={(over && !writing) || undefined} {...(writing ? {} : catches)}>
      <div className="page-name">
        {writing ? <span /> : <textarea {...field} data-busy={busy || undefined} />}
        {last && !draft && !writing && <button onClick={() => void undo()}>收回</button>}
        <Round round={round} />
      </div>
      {problem && <p role="status">{problem}</p>}
      <div className="passages" ref={shelf}>
        {days && !list.length && writing && <p className="nothing">之前還沒有內容</p>}
        {list.slice(0, shown).map((d) => (
          <DayOf key={d.day} {...d} open={() => open(d.day)} grab={grab} take={(text) => void put({ day: d.day, text }, editor.here()).catch(fail)} />
        ))}
      </div>
      <div className="landing" ref={mark} hidden />
    </aside>
  );
}

function DayOf({ day, text, open, grab, take }: Day & { open: () => void; grab: (e: React.PointerEvent, what: Held, label: string) => void; take: (text: string) => void }) {
  const pieces = useMemo(() => {
    const asset = (href: string) => assetUrl(`~daily/${day}/${href.replace(/^\.\//, "")}`, () => 0);
    return tokenize(text)
      .filter((t, i) => i || t.type !== "heading")
      .map((t) => ({ raw: t.raw.trim(), html: { __html: renderMarkdown(t.raw, asset) } }));
  }, [day, text]);
  const all = pieces.map((p) => p.raw).join("\n\n");
  const [name, more] = named(day);
  return (
    <section>
      <button className="day" title={day === today() ? "打開今天" : "打開這一天"} onClick={open} onPointerDown={(e) => all && grab(e, { day, text: all }, name)}>
        {name}<small>{more}</small>
      </button>
      {pieces.map((p, i) => (
        <div key={i} className="passage" data-kind="only" onPointerDown={(e) => !(e.target as Element).closest("button") && grab(e, { day, text: p.raw }, plainText(p.raw) || "圖片")}>
          <button className="take" aria-label="放進正文" title="放進正文" onClick={() => take(p.raw)}>←</button>
          <div className="text prose" onClick={(e) => (e.target as Element).closest("a") && e.preventDefault()} onDragStart={(e) => e.preventDefault()} dangerouslySetInnerHTML={p.html} />
        </div>
      ))}
    </section>
  );
}
