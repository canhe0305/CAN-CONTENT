import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api, type External, type Stats } from "./api";
import { Editor } from "./editor";
import { History } from "./History";
import { Session } from "./session";

const LAST = "last-project";
const STATE_TEXT = { saved: "已儲存", dirty: "儲存中", conflict: "未儲存", error: "儲存失敗" };

export function App() {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor>(null);
  const session = useRef<Session>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [name, setName] = useState("");
  const [stats, setStats] = useState<Stats>({ words: 0, minutes: 0 });
  const [notice, setNotice] = useState("");
  const [slidesError, setSlidesError] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [revision, bump] = useReducer((n: number) => n + 1, 0);
  const [ready, setReady] = useState(false);

  const fail = useCallback((e: unknown) => setNotice(String(e)), []);

  const statsTimer = useRef(0);
  const refreshStats = useCallback(() => {
    clearTimeout(statsTimer.current);
    statsTimer.current = window.setTimeout(() => {
      const text = editor.current!.text();
      api.analyze(text).then((a) => setStats(a.stats), fail);
    }, 150);
  }, [fail]);

  const changed = useCallback(() => {
    redraw();
    refreshStats();
    if (session.current?.state === "saved") bump();
  }, [refreshStats]);

  /** 任何會離開或改寫目前內容的操作，都必須先通過這裡 */
  const settle = useCallback(async () => {
    const s = session.current;
    if (!s || (await s.flush())) return true;
    setNotice(s.state === "conflict" ? "請先處理 main.md 的外部修改" : `main.md 儲存失敗：${s.error}`);
    return false;
  }, []);

  const openPath = useCallback(
    async (path: string) => {
      if (!(await settle())) return;
      try {
        const snap = await api.open(path);
        session.current?.dispose();
        session.current = new Session(snap.root, snap, editor.current!, changed);
        localStorage.setItem(LAST, snap.root);
        setName(snap.name);
        setSlidesError(snap.slides_error !== null);
        setNotice("");
        changed();
      } catch (e) {
        fail(e);
      }
    },
    [changed, fail, settle],
  );

  const choose = useCallback(async () => {
    const path = await pickFolder({ directory: true, title: "選擇專案資料夾" });
    if (path) await openPath(path);
  }, [openPath]);

  useEffect(() => {
    editor.current = new Editor(host.current!, () => session.current?.edited());
    const onExternal = (e: External) => {
      if (e.kind === "main") session.current?.external(e.text, e.sha);
      else if (e.kind === "main_unreadable") setNotice(e.error);
      else if (e.kind === "slides_invalid") setSlidesError(true);
      else if (e.kind === "slides") {
        setSlidesError(false);
        bump();
      }
    };
    const offs = [
      listen<{ root: string; event: External }>("external", ({ payload }) => {
        if (payload.root === session.current?.root) onExternal(payload.event);
      }),
      getCurrentWindow().onCloseRequested(async (e) => {
        if (!(await settle())) e.preventDefault();
      }),
    ];
    const blur = () => void session.current?.flush();
    addEventListener("blur", blur);
    void (async () => {
      const path = (await api.initialPath()) ?? localStorage.getItem(LAST);
      if (path) await openPath(path);
      setReady(true);
    })();
    return () => {
      removeEventListener("blur", blur);
      offs.forEach((p) => void p.then((off) => off()));
      session.current?.dispose();
      editor.current?.destroy();
    };
  }, [openPath, settle]);

  const save = useCallback(
    async (label: string) => {
      if (!(await settle())) return;
      try {
        setNotice((await api.snapshot(label)) ? "" : "內容與上一個快照相同，沒有重複保存");
        bump();
      } catch (e) {
        fail(e);
      }
    },
    [fail, settle],
  );

  const restore = useCallback(
    async (id: string, mainOnly: boolean) => {
      if (!(await settle())) return;
      try {
        const snap = await api.rollback(id, mainOnly);
        session.current!.adopt(snap.main ?? "", snap.main_sha);
        setNotice("已還原");
        bump();
      } catch (e) {
        fail(e);
      }
    },
    [fail, settle],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key === "s") {
        e.preventDefault();
        void settle();
      } else if (e.key === "o") {
        e.preventDefault();
        void choose();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [choose, settle]);

  const s = session.current;
  return (
    <div className="app">
      {s && (
        <header>
          <button className="project" onClick={() => void choose()} title={`${s.root}\n點擊以開啟其他資料夾`}>
            {name}
          </button>
          <span className="stats">
            {stats.words.toLocaleString()} 字，約 {stats.minutes} 分鐘
          </span>
          <span className="state" data-state={s.state} role="status">
            {STATE_TEXT[s.state]}
          </span>
          <button aria-pressed={drawer} onClick={() => setDrawer(!drawer)}>
            版本歷史
          </button>
        </header>
      )}
      {s?.state === "conflict" && (
        <div className="bar warn" role="alert">
          <span>main.md 在別處被修改，而這裡也有未儲存的內容。</span>
          <button onClick={() => s.takeTheirs()}>載入外部版本</button>
          <button onClick={() => s.keepMine()}>保留這裡的內容</button>
        </div>
      )}
      {s?.state === "error" && (
        <div className="bar warn" role="alert">
          <span>儲存失敗：{s.error}</span>
          <button onClick={() => void s.flush()}>重試</button>
        </div>
      )}
      {slidesError && (
        <div className="bar" role="status">
          <span>slides.json 目前無法解析，可能正在被其他工具寫入。檔案未被改動，修復後會自動載入。</span>
        </div>
      )}
      {notice && (
        <div className="bar" role="status">
          <span>{notice}</span>
          <button onClick={() => setNotice("")}>關閉</button>
        </div>
      )}
      <main>
        <div className="editor" ref={host} hidden={!s} />
        {!s && ready && (
          <div className="welcome">
            <h1>CAN-INPUT</h1>
            <p>選一個資料夾開始。正文會存成裡面的 main.md，任何編輯器都能打開。</p>
            <button className="primary" onClick={() => void choose()}>
              開啟資料夾
            </button>
          </div>
        )}
        {s && drawer && <History key={s.root} revision={revision} save={save} restore={restore} fail={fail} />}
      </main>
    </div>
  );
}
