import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, assetUrl, type Analysis, type Block, type External, type HistoryItem, type Snapshot } from "./api";
import { telling } from "./arrange";
import { Beside, bring, useImages, type Reference } from "./Beside";
import { DeckStore, draftOf, pageFor, slugOf } from "./deck";
import { Editor } from "./editor";
import { ExportMenu } from "./ExportMenu";
import { History, nameOf } from "./History";
import { Import } from "./Import";
import { Present } from "./Present";
import { langOf, renderMarkdown } from "./render";
import { Session } from "./session";
import { Settings } from "./Settings";
import { Slides } from "./Slides";

const LAST = "last-project";
const ASKED = "import-asked:";
const STATE_TEXT = { saved: "", dirty: "儲存中", conflict: "未儲存", error: "儲存失敗" };
const FILE = { main: "main.md", slides: "slides.json" };
const NOTHING: Analysis = { blocks: [], stats: { words: 0, minutes: 0 }, links: [] };
const tick = (n: number) => n + 1;

type Project = { root: string; name: string; main: Session; slides: Session };
type View = "doc" | "slides";

export function App() {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor>(null);
  const project = useRef<Project>(null);
  const [, redraw] = useReducer(tick, 0);
  const [analysis, setAnalysis] = useState(NOTHING);
  const [{ text: notice, undo }, putNotice] = useState<{ text: string; undo?: () => void }>({ text: "" });
  const setNotice = useCallback((text: string, undo?: () => void) => putNotice({ text, undo }), []);
  const [slidesError, setSlidesError] = useState(false);
  const [drawer, setDrawer] = useState<"history" | "settings" | null>(null);
  const [importing, setImporting] = useState<{ paths: string[] } | null>(null);
  const [revision, bump] = useReducer(tick, 0);
  const [assetRevision, bumpAssets] = useReducer((_: number) => Date.now(), 0);
  /** 放在旁邊參考的內容；version 有值代表是歷史版本 */
  const [beside, setBeside] = useState<{ items: Reference[]; at: number; version?: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("doc");
  const [current, setCurrent] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [exported, setExported] = useState<{ path: string; note: string } | null>(null);
  const [peek, setPeek] = useState<Block[] | null>(null);

  const fail = useCallback((e: unknown) => setNotice(String(e)), [setNotice]);
  const asset = useCallback((href: string) => assetUrl(href, assetRevision), [assetRevision]);

  const analyzeTimer = useRef(0);
  const analyzeSeq = useRef(0);
  const reanalyze = useCallback(() => {
    clearTimeout(analyzeTimer.current);
    analyzeTimer.current = window.setTimeout(() => {
      const seq = ++analyzeSeq.current;
      const cards = store.current!.slides.map(({ id, title, source, snapshot }) => ({ id, title, source, snapshot }));
      api.analyze(editor.current!.text(), cards).then((a) => seq === analyzeSeq.current && setAnalysis(a), fail);
    }, 120);
  }, [fail]);

  const store = useRef<DeckStore>(null);
  store.current ??= new DeckStore(
    () => project.current?.name ?? "",
    () => project.current?.slides.edited(),
  );

  const changed = useCallback(() => {
    redraw();
    reanalyze();
    const p = project.current;
    if (p?.main.state === "saved" && p.slides.state === "saved") bump();
  }, [reanalyze]);

  /** 任何會離開或改寫目前內容的操作，都必須先通過這裡 */
  const settle = useCallback(async () => {
    const p = project.current;
    for (const s of p ? [p.main, p.slides] : []) {
      if (await s.flush()) continue;
      setNotice(
        s.state === "conflict" ? `請先處理 ${FILE[s.doc]} 的外部修改` : `${FILE[s.doc]} 儲存失敗：${s.error}`,
      );
      return false;
    }
    return true;
  }, []);

  const openPath = useCallback(
    async (path: string) => {
      if (!(await settle())) return;
      try {
        const snap = await api.open(path);
        project.current?.main.dispose();
        project.current?.slides.dispose();
        editor.current!.reset(snap.main.text ?? "");
        store.current!.replace(snap.slides.text ?? "");
        project.current = {
          root: snap.root,
          name: snap.name,
          main: new Session(snap.root, "main", snap.main, editor.current!, changed),
          slides: new Session(snap.root, "slides", snap.slides, store.current!, changed),
        };
        localStorage.setItem(LAST, snap.root);
        setSlidesError(snap.slides_error !== null);
        setNotice("");
        setCurrent(null);
        setPeek(null);
        setBeside(null);
        // 只有投影片、沒有正文的專案直接進投影片
        setView(snap.main.text === null && snap.slides.text !== null ? "slides" : "doc");
        bumpAssets();
        changed();
        setImporting(null);
        // 只有還沒整理過的資料夾才主動詢問，而且只問一次
        if (snap.main.text === null && snap.slides.sha === null && !localStorage.getItem(ASKED + snap.root)) {
          const paths = await api.importScan();
          if (paths.length) {
            localStorage.setItem(ASKED + snap.root, "1");
            setImporting({ paths });
          }
        }
      } catch (e) {
        fail(e);
      }
    },
    [changed, fail, settle],
  );

  const choose = useCallback(
    async (quick = false) => {
      const path = await pickFolder({ directory: true, title: "選擇專案資料夾" });
      if (!path) return;
      await openPath(path);
      if (!quick || !project.current) return;
      if (!store.current!.slides.length)
        setCurrent(store.current!.insert([{ layout: "cover", valign: "middle", title: project.current.name }]));
      setView("slides");
    },
    [openPath],
  );

  const reveal = useCallback((line: number) => {
    setView("doc");
    requestAnimationFrame(() => editor.current!.goToLine(line));
  }, []);

  /** 全應用唯一的連結規則：#slug 先找投影頁，找不到再看正文；其餘交給系統瀏覽器 */
  const follow = (href: string) => {
    if (!href.startsWith("#")) return void api.openLink(href).catch(fail);
    const slug = slugOf(href);
    const at = analysis.blocks.findIndex((b) => b.heading?.slug === slug);
    if (view === "doc") {
      if (at >= 0) reveal(analysis.blocks[at].start_line);
      else setNotice(`找不到 #${slug}`);
      return;
    }
    const page = pageFor(slug, analysis);
    if (page) return setCurrent(page);
    if (at < 0) return setNotice(`找不到 #${slug}`);
    const level = analysis.blocks[at].heading!.level;
    const end = analysis.blocks.findIndex((b, i) => i > at && b.heading && b.heading.level <= level);
    setPeek(analysis.blocks.slice(at, end < 0 ? undefined : end));
  };
  const followRef = useRef(follow);
  followRef.current = follow;
  const assetRef = useRef(asset);
  assetRef.current = asset;
  useEffect(() => editor.current?.refresh(), [assetRevision]);

  useEffect(() => {
    editor.current = new Editor(host.current!, {
      edited: () => project.current?.main.edited(),
      asset: (href) => assetRef.current(href),
      open: (href) => followRef.current(href),
      paste: async (image) => {
        try {
          return await api.importBytes(new Uint8Array(await image.arrayBuffer()));
        } catch (e) {
          fail(e);
          return null;
        }
      },
    });
    const onExternal = (e: External) => {
      const p = project.current!;
      if (e.kind === "main") p.main.external(e.text, e.sha);
      else if (e.kind === "slides") {
        setSlidesError(false);
        p.slides.external(e.text, e.sha);
      } else if (e.kind === "main_unreadable") setNotice(e.error);
      else if (e.kind === "slides_invalid") setSlidesError(true);
      else bumpAssets();
    };
    const offs = [
      listen<{ root: string; event: External }>("external", ({ payload }) => {
        if (payload.root === project.current?.root) onExternal(payload.event);
      }),
      getCurrentWindow().onCloseRequested(async (e) => {
        if (!(await settle())) e.preventDefault();
      }),
    ];
    const blur = () => {
      void project.current?.main.flush();
      void project.current?.slides.flush();
    };
    addEventListener("blur", blur);
    void (async () => {
      const path = (await api.initialPath()) ?? localStorage.getItem(LAST);
      if (path) await openPath(path);
      setReady(true);
    })();
    return () => {
      removeEventListener("blur", blur);
      offs.forEach((p) => void p.then((off) => off()));
      editor.current?.destroy();
    };
  }, [fail, openPath, settle]);

  const save = useCallback(
    async (label: string) => {
      if (!(await settle())) return;
      try {
        setNotice((await api.snapshot(label)) ? "" : "沒有新的改動");
        bump();
      } catch (e) {
        fail(e);
      }
    },
    [fail, settle],
  );

  const restore = useCallback(
    async (id: string, mainOnly = false) => {
      if (!(await settle())) return;
      try {
        const snap: Snapshot = await api.rollback(id, mainOnly);
        project.current!.main.adopt(snap.main.text ?? "", snap.main.sha);
        if (!mainOnly) project.current!.slides.adopt(snap.slides.text ?? "", snap.slides.sha);
        const before = (await api.history())[1]?.id;
        setNotice("已還原", before ? () => void restoreRef.current(before, mainOnly) : undefined);
        bump();
      } catch (e) {
        fail(e);
      }
    },
    [fail, settle, setNotice],
  );
  const restoreRef = useRef(restore);
  restoreRef.current = restore;

  const openVersion = async (item: HistoryItem | null) => {
    if (!item) return setBeside(null);
    if (!(await settle())) return;
    try {
      const v = await api.historyCompare(item.id);
      setBeside({ version: item.id, at: 0, items: [{ id: item.id, name: nameOf(item), text: v.main_then, slides: v.slides_then }] });
      if (v.main_changed !== v.slides_changed) setView(v.main_changed ? "doc" : "slides");
    } catch (e) {
      fail(e);
    }
  };
  const startImport = async () => {
    if (!(await settle())) return;
    try {
      setImporting({ paths: await api.importScan() });
    } catch (e) {
      fail(e);
    }
  };
  /** 選錯主稿時對調：旁邊這份成為正文，原本的正文放到旁邊 */
  const swap = async () => {
    if (!beside || !(await settle())) return;
    try {
      const item = beside.items[beside.at];
      const mine = editor.current!.text();
      const text = await bring(item.text, item.images);
      await api.snapshot("");
      editor.current!.replace(text, true);
      const items = beside.items.with(beside.at, { ...item, id: `${item.id}*`, text: mine });
      setBeside({ ...beside, items });
      setNotice("");
      bump();
    } catch (e) {
      fail(e);
    }
  };
  const imported = async (snap: Snapshot, wrote: boolean, items: Reference[]) => {
    const p = project.current!;
    const pages = store.current!.slides.length;
    p.main.adopt(snap.main.text ?? "", snap.main.sha);
    p.slides.adopt(snap.slides.text ?? "", snap.slides.sha);
    setImporting(null);
    setBeside(items.length ? { items, at: 0 } : null);
    if (items.length) setView("doc");
    else if (snap.main.text === null) setView("slides");
    setCurrent(store.current!.slides[pages]?.id ?? null);
    bumpAssets();
    bump();
    if (!wrote) return;
    const before = (await api.history())[1]?.id;
    setNotice("已匯入", before ? () => void restore(before) : undefined);
  };
  const writeDraft = () => {
    editor.current!.replace(draftOf(store.current!.slides), true);
    setView("doc");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (importing) return;
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "s" && !e.shiftKey) void settle();
      else if (key === "o" && !e.shiftKey) void choose();
      else if (key === "z" && view === "slides" && !(e.target as Element).closest?.(".history"))
        store.current!.step(e.shiftKey ? "redo" : "undo");
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [choose, settle, view, importing]);

  useEffect(() => {
    if (!peek) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPeek(null);
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [peek]);

  const peekHtml = useMemo(
    () => peek && { __html: renderMarkdown(peek.map((b) => b.source).join("\n\n"), asset) },
    [peek, asset],
  );

  const side = beside?.items[beside.at];
  const labels = useMemo(
    () => beside?.items.map((x, i) => (beside.version ? x.name : telling([...beside.items.map((y) => y.text), editor.current!.text()], i) || x.name)),
    [beside],
  );
  const sideAsset = useImages(side?.images, asset);

  const p = project.current;
  const sessions = p ? [p.main, p.slides] : [];
  const worst = (["conflict", "error", "dirty"] as const).find((k) => sessions.some((s) => s.state === k)) ?? "saved";
  const { stats } = analysis;
  const lang = useMemo(
    () => langOf(analysis.blocks.map((b) => b.source).join("") + (store.current!.text())),
    [analysis],
  );

  return (
    <div className="app">
      {p && (
        <header>
          <button className="project" onClick={() => void choose()} title={`${p.root}\n點擊以開啟其他資料夾`}>
            {p.name}
          </button>
          <div className="tabs" role="group" aria-label="視圖">
            <button aria-pressed={view === "doc"} onClick={() => setView("doc")}>
              文檔
            </button>
            <button aria-pressed={view === "slides"} onClick={() => setView("slides")}>
              投影片
            </button>
          </div>
          <span className="stats" title={`約 ${stats.minutes} 分鐘`}>
            {stats.words.toLocaleString()} 字
          </span>
          <span className="state" data-state={worst} role="status">
            {STATE_TEXT[worst]}
          </span>
          <ExportMenu
            name={p.name}
            text={() => editor.current!.text()}
            slides={store.current!.slides}
            settle={settle}
            notify={setNotice}
            exported={setExported}
          />
          <button aria-pressed={drawer === "history"} onClick={() => setDrawer(drawer === "history" ? null : "history")}>
            歷史
          </button>
          <button aria-pressed={drawer === "settings"} onClick={() => setDrawer(drawer === "settings" ? null : "settings")}>
            設置
          </button>
        </header>
      )}
      {sessions.map((s) =>
        s.state === "conflict" ? (
          <div key={s.doc} className="bar warn" role="alert">
            <span>{FILE[s.doc]} 在別處被修改，而這裡也有未儲存的內容。</span>
            <button onClick={() => s.takeTheirs()}>載入外部版本</button>
            <button onClick={() => s.keepMine()}>保留這裡的內容</button>
          </div>
        ) : s.state === "error" ? (
          <div key={s.doc} className="bar warn" role="alert">
            <span>
              {FILE[s.doc]} 儲存失敗：{s.error}
            </span>
            <button onClick={() => void s.flush()}>重試</button>
          </div>
        ) : null,
      )}
      {slidesError && (
        <div className="bar" role="status">
          <span>slides.json 目前無法解析，可能正在被其他工具寫入。檔案未被改動，修復後會自動載入。</span>
        </div>
      )}
      {notice && (
        <div className="bar" role="status">
          <span>{notice}</span>
          {undo && <button onClick={undo}>復原</button>}
          <button aria-label="關閉" onClick={() => setNotice("")}>
            ✕
          </button>
        </div>
      )}
      {exported && (
        <div className="bar" role="status">
          <span>
            已匯出 {exported.path.split(/[\\/]/).pop()}。{exported.note}
          </span>
          <button onClick={() => void api.reveal(exported.path).catch(fail)}>顯示檔案</button>
          <button aria-label="關閉" onClick={() => setExported(null)}>✕</button>
        </div>
      )}
      <main lang={lang}>
        <div className="editor" ref={host} hidden={!p || view !== "doc"} />
        {p && view === "slides" && (
          <Slides
            key={`slides:${p.root}`}
            store={store.current!}
            analysis={analysis}
            asset={asset}
            current={current}
            select={setCurrent}
            follow={follow}
            present={() => setPresenting(true)}
            fail={fail}
          />
        )}
        {p && side && (view === "doc" || side.slides !== undefined) && (
          <aside className="beside" data-view={view} aria-label="參考">
            <div className="page-name">
              {beside!.items.map((x, i) => (
                <button key={x.id} aria-pressed={x === side} title={beside!.version ? undefined : x.name} onClick={() => setBeside({ ...beside!, at: i })}>
                  {labels![i]}
                </button>
              ))}
              <span />
              {beside!.version && (
                <button onClick={() => void restore(beside!.version!, view === "doc")}>{view === "doc" ? "還原" : "全部還原"}</button>
              )}
              {!beside!.version && view === "doc" && (
                <button aria-label="和正文對調" title="和正文對調" onClick={() => void swap()}>
                  ⇄
                </button>
              )}
              <button aria-label="關閉" onClick={() => setBeside(null)}>
                ✕
              </button>
            </div>
            <Beside
              key={`${side.id}:${view}`}
              item={side}
              view={view}
              editor={editor.current!}
              deck={store.current!.text()}
              current={Math.max(0, store.current!.slides.findIndex((s) => s.id === current))}
              select={(n) => setCurrent(store.current!.slides[n]?.id ?? null)}
              asset={sideAsset}
              fail={fail}
            />
          </aside>
        )}
        {!p && ready && (
          <div className="welcome">
            <h1>CAN-INPUT</h1>
            <button className="primary" onClick={() => void choose()}>
              開啟資料夾
            </button>{" "}
            <button className="outlined" onClick={() => void choose(true)}>
              新簡報
            </button>
          </div>
        )}
        {p && drawer === "settings" && (
          <Settings
            key={`settings:${p.root}`}
            revision={revision}
            asset={asset}
            settle={settle}
            startImport={() => void startImport()}
            draft={store.current!.slides.length && !editor.current!.text().trim() ? writeDraft : null}
            changed={bump}
            notify={setNotice}
          />
        )}
        {p && drawer === "history" && <History key={`history:${p.root}`} revision={revision} save={save} open={beside?.version ?? null} select={(i) => void openVersion(i)} fail={fail} />}
      </main>
      {p && importing && (
        <Import key={p.root} {...importing} main={editor.current!.text()} close={() => setImporting(null)} done={(...a) => void imported(...a).catch(fail)} />
      )}
      {presenting && (
        <Present
          lang={lang}
          slides={store.current!.slides}
          current={current}
          asset={asset}
          select={setCurrent}
          follow={follow}
          close={() => setPresenting(false)}
          paused={peek !== null}
        />
      )}
      {peekHtml && (
        <aside className="peek" aria-label="正文原文">
          <button className="outlined" autoFocus onClick={() => setPeek(null)}>
            關閉
          </button>
          <div
            className="prose"
            dangerouslySetInnerHTML={peekHtml}
            onClick={(e) => {
              const a = (e.target as Element).closest("a");
              if (!a) return;
              e.preventDefault();
              follow(a.getAttribute("href")!);
            }}
          />
        </aside>
      )}
    </div>
  );
}
