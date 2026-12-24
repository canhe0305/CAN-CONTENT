import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, isDocument, type Analysis, type Block, type External, type Library, type Wrote } from "../shared/api";
import { telling } from "../shared/arrange";
import { Browse } from "../home/Browse";
import { Tree } from "../home/Tree";
import { useImages } from "../versions/Beside";
import { TextMenu } from "../editor/TextMenu";
import { Marks } from "../slides/SlideView";
import { Days } from "../daily/Days";
import { Devour } from "../transfer/Devour";
import { cardsOf, DeckStore, draftOf, pageFor, slugOf, type Slide } from "../slides/deck";
import { Editor, type Place } from "../editor/editor";
import { Header, type Side } from "./Header";
import { Notices, FILE } from "./Notices";
import { Peek } from "./Peek";
import { leaving } from "./Recover";
import { useFileDrop } from "./fileDrop";
import type { Project } from "./desk";
import { useAssets } from "./assets";
import { useDaily } from "./daily";
import { Edge, useWidths } from "./Edge";
import { useFolders } from "./folders";
import { useIntake, type Importing } from "./intake";
import { useKeys } from "./keys";
import { useNotice } from "./notice";
import { useOutside } from "./outside";
import { useRevisions } from "./revisions";
import { useSmall } from "./small";
import { useSummon } from "./summon";
import { firstFile, useTree } from "./tree";
import { Reading, type Showing } from "../versions/Reading";
import { History } from "../versions/History";
import { Import } from "../transfer/Import";
import { besides, moreExports } from "../plugins";
import { Mini } from "../daily/Mini";
import { everyoneSaved, journal } from "../daily/journal";
import type { PadHandle } from "../daily/Pad";
import { weave } from "../shared/weave";
import { Present } from "../slides/Present";
import { langOf, titleOf } from "../shared/render";
import { Session } from "../shared/session";
import { asking } from "../shared/ask";
import { Settings } from "../settings/Settings";
import { Slides } from "../slides/Slides";
import { isVersion, say, useLanguage } from "../shared/language";

const LAST = "last-project";
const ASKED = "import-asked:";
const NOTHING: Analysis & { text: string } = { text: "", blocks: [], stats: { words: 0, minutes: 0 }, links: [] };
const tick = (n: number) => n + 1;

/** again：上一個畫面出錯，這是重新打開的 */
export function App({ again = false }: { again?: boolean }) {
  const speaking = useLanguage();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor>(null);
  const project = useRef<Project>(null);
  const store = useRef<DeckStore>(null);
  const desk = { editor, store, project };
  /** 這次由 App 建立的資料夾；什麼都沒寫就離開時收回 */
  const made = useRef<string>(null);
  const [, redraw] = useReducer(tick, 0);
  const [analysis, setAnalysis] = useState(NOTHING);
  const { notice, undo, setNotice, fail } = useNotice();
  const { asset, assetRevision, bumpAssets } = useAssets();
  const [folders, setFolders] = useState<Library[]>([]);
  const [slidesError, setSlidesError] = useState(false);
  const [side, setSide] = useState<Side>(null);
  const [setting, setSetting] = useState(false);
  const [importing, setImporting] = useState<Importing>(null);
  const [revision, bump] = useReducer(tick, 0);
  /** 放在旁邊參考的內容；version 有值代表是以前的版本 */
  const [beside, setBeside] = useState<Showing | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useWidths(editor);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [ready, setReady] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [exported, setExported] = useState<{ path: string; note: string } | null>(null);
  const [peek, setPeek] = useState<Block[] | null>(null);
  const closePeek = useCallback(() => setPeek(null), []);

  const { outside, forget, wrote } = useOutside({ ...desk, setBeside, setSide, bump, fail });

  const keepStyleRef = useRef(() => {});
  const analyzeTimer = useRef(0);
  const analyzeSeq = useRef(0);
  /** 剛整理過：投影片連著的段落只是換了排法，不算改過 */
  const repin = useRef(false);
  const reanalyze = useCallback(() => {
    clearTimeout(analyzeTimer.current);
    analyzeTimer.current = window.setTimeout(() => {
      if (unsaved.current) keepStyleRef.current();
      const seq = ++analyzeSeq.current;
      const cards = cardsOf(store.current!.slides);
      const text = editor.current!.text();
      api.analyze(text, cards).then((a) => seq === analyzeSeq.current && setAnalysis({ ...a, text }), fail);
    }, 120);
  }, [fail]);
  useEffect(() => {
    if (!repin.current || analysis.text !== editor.current!.text()) return;
    repin.current = false;
    store.current!.regroup(analysis.blocks, analysis.links);
  }, [analysis]);

  store.current ??= new DeckStore(
    () => project.current?.name ?? "",
    () => (wrote(), project.current?.slides.edited()),
  );

  /** 正文的顏色與字號寫回檔案；unsaved 代表使用者動過正文，位置可能跟著變了 */
  const unsaved = useRef(false);
  const keepStyle = useCallback(() => {
    unsaved.current = false;
    store.current!.style = editor.current!.style();
  }, []);
  keepStyleRef.current = keepStyle;
  store.current.loaded = () => {
    unsaved.current = false;
    editor.current!.setStyle(store.current!.style);
  };

  const changed = useCallback(() => {
    redraw();
    reanalyze();
    const p = project.current;
    if (p?.main.state === "saved" && p.slides.state === "saved") bump();
  }, [reanalyze]);

  /** 任何會離開或改寫目前內容的操作，都必須先通過這裡 */
  const settle = useCallback(async () => {
    const p = project.current;
    if (p && unsaved.current) keepStyleRef.current();
    for (const s of p ? [p.main, p.slides] : []) {
      if (await s.flush()) continue;
      setNotice(
        s.state === "conflict" ? say.settleFirst(FILE[s.doc]) : say.fileSaveFailed(FILE[s.doc], s.error),
      );
      return false;
    }
    if (await journal.flush()) return true;
    setNotice(say.dailySaveFailed(journal.error));
    return false;
  }, []);

  const [visit, arriving] = useReducer(tick, 0);
  const dailyAt = useRef("");
  /** 每份文件離開時在哪裡 */
  const places = useRef(new Map<string, Place>());
  const leavePlace = () => void (project.current && places.current.set(project.current.root, editor.current!.place()));

  const load = useCallback(
    async (path: string) => {
      try {
        if (!(await settle())) return false;
        let snap = await api.open(path);
        // 打開的這段時間裡又寫了字：後台已經換過去，先換回來存好，一個字都不能少
        for (let p = project.current; p && [p.main, p.slides].some((s) => s.state !== "saved"); ) {
          await api.open(p.root);
          if (!(await settle())) return false;
          snap = await api.open(path);
        }
        forget();
        leavePlace();
        project.current?.main.dispose();
        project.current?.slides.dispose();
        editor.current!.reset(snap.main.text ?? "", places.current.get(snap.root));
        store.current!.replace(snap.slides.text ?? "");
        project.current = {
          root: snap.root,
          name: snap.name,
          isNote: snap.is_note,
          main: new Session(snap.root, "main", snap.main, editor.current!, changed, outside, {
            // Daily 開在正文時，別的視窗也還在往裡面寫
            merge: snap.root === dailyAt.current ? (base, theirs) => editor.current!.absorb(weave(base, editor.current!.text(), theirs)) : undefined,
          }),
          slides: new Session(snap.root, "slides", snap.slides, store.current!, changed, outside),
        };
        try {
          localStorage.setItem(LAST, snap.root);
        } catch {
          /* ignore */
        }
        setSlidesError(snap.slides_error !== null);
        setNotice("");
        setCurrent(null);
        setPeek(null);
        setBeside(null);
        // 只有投影片、沒有正文的專案直接打開投影片
        setSide(snap.main.text === null && snap.slides.text !== null ? "slides" : null);
        bumpAssets();
        changed();
        arriving();
        setImporting(null);
        // 只有還沒整理過的舊式資料夾才主動詢問，而且只問一次
        if (!snap.is_note && snap.main.text === null && snap.slides.sha === null && !localStorage.getItem(ASKED + snap.root)) {
          const paths = await api.importScan();
          if (paths.length) {
            localStorage.setItem(ASKED + snap.root, "1");
            setImporting({ paths });
          }
        }
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [changed, fail, forget, outside, settle],
  );
  /** 一份一份照順序打開。連點兩份時，畫面和後台才會停在同一份，也就是最後點的那份 */
  const opening = useRef<Promise<unknown>>(Promise.resolve());
  const openPath = useCallback((path: string) => {
    const mine = opening.current.then(() => load(path));
    opening.current = mine;
    return mine;
  }, [load]);

  const closeDocRef = useRef<() => Promise<void>>(async () => {});
  // 不變的，左欄才不必每打一個字就整個重畫
  const closeNow = useCallback(() => closeDocRef.current(), []);
  const currentRoot = useCallback(() => project.current?.root ?? null, []);
  const { treeNodes, treeRev, treeOpen, toggleTree, refreshTree, glanceTree, createSubfolder, renameInTree, trashInTree, duplicateInTree, comparePaths, mergeIntoCurrent, mergeIntoNew } = useTree({
    currentRoot,
    settle,
    openPath,
    closeDoc: closeNow,
    setFolders,
    setBeside,
    setSide,
    setImporting,
    fail,
  });
  const closeDoc = useCallback(async () => {
    if (!(await settle())) return;
    const p = project.current;
    if (p && p.root === made.current) await api.dropEmpty(p.root).catch(fail);
    forget();
    leavePlace();
    project.current?.main.dispose();
    project.current?.slides.dispose();
    project.current = null;
    setImporting(null);
    setMenu(null);
    setPeek(null);
    setBeside(null);
    setSide(null);
    setExported(null);
    setNotice("");
    await refreshTree();
    redraw();
  }, [fail, forget, refreshTree, settle, setNotice]);
  closeDocRef.current = closeDoc;
  const { dailyRoot, openDaily, leaveDaily, moveDaily } = useDaily({ ...desk, dailyAt, settle, openPath, closeDoc, refreshTree, setNotice, fail });

  const { small, size, round, grow } = useSmall({ settle, fail, open: () => !!project.current, back: refreshTree });
  const roundRef = useRef(round);
  roundRef.current = round;
  useEffect(() => {
    // 開著的正好是 Daily，而它在別處被寫了
    const off = listen<Wrote>("daily", ({ payload: d }) => {
      const p = project.current;
      if (p?.root === d.root) void p.main.sync(api.daily, d.sha).catch(fail);
    });
    void api.hotkey().then((ok) => ok || setNotice(say.hotkeyTaken), () => {});
    return () => void off.then((f) => f());
  }, []);
  const { keepVersion, restore, openVersion, openKept, goBack, swap } = useRevisions({ ...desk, beside, setBeside, setSide, openPath, refreshTree, settle, forget, bump, setNotice, fail });
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  const reveal = useCallback((line: number) => {
    requestAnimationFrame(() => editor.current!.goToLine(line));
  }, []);

  const create = useCallback(
    async (name = "", dir?: string, folder = false) => {
      try {
        const path = await (folder ? api.create(name) : api.createNote(name, dir));
        await refreshTree();
        if (!(await openPath(path))) return false;
        made.current = project.current!.root;
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [fail, openPath, refreshTree],
  );
  const createDoc = useCallback(async (dir?: string) => {
    if (await create("", dir)) editor.current!.goToLine(1);
  }, [create]);
  // Daily 的檔案從哪裡點都是打開 Daily
  const openInTree = useCallback((path: string) => void (path === dailyAt.current || path === `${dailyAt.current}/main.md` ? openDaily() : openPath(path)), [openDaily, openPath]);
  const openCreateFolder = useCallback(() => setBrowsing("create"), []);
  const { eaten, setEaten, importAs, cancelImport, pickImages, saveImages, insertPicture, startImport, takeFiles, imported } = useIntake({
    ...desk, importing, setImporting, create, refreshTree, goHome: closeDoc, settle, restore, reveal, setBeside, setSide, setCurrent, bumpAssets, bump, setNotice, fail,
    tidied: (did) => (repin.current = did) && reanalyze(),
  });
  const { browsing, setBrowsing, choose, openFolder, newFolder, importFiles, bySystem } = useFolders({ project, openPath, importAs, refreshTree, fail });

  /** 插件在正文右邊的那一欄 */
  const plugin = besides();
  const [link, setLink] = useState<{ url: string; turn: number } | null>(null);
  /** 全應用唯一的連結規則：#slug 先找投影頁，找不到再看正文；網址交給右邊的瀏覽器，沒開就是系統的 */
  const follow = (href: string, from: "text" | "slides" = "slides") => {
    if (!href.startsWith("#")) {
      if (!plugin?.links || presenting || !/^https?:/i.test(href)) return void api.openLink(href).catch(fail);
      setLink((l) => ({ url: href, turn: (l?.turn ?? 0) + 1 }));
      return side === "plugin" ? undefined : toggle("plugin");
    }
    const slug = slugOf(href);
    const at = analysis.blocks.findIndex((b) => b.heading?.slug === slug);
    if (from === "text") {
      if (at >= 0) reveal(analysis.blocks[at].start_line);
      else setNotice(say.notFound(`#${slug}`));
      return;
    }
    const page = pageFor(slug, analysis);
    if (page) return setCurrent(page);
    if (at < 0) return setNotice(say.notFound(`#${slug}`));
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
      edited: () => {
        unsaved.current = true;
        wrote();
        project.current?.main.edited();
      },
      inked: () => keepStyleRef.current(),
      lost: () => setNotice(say.imageLost),
      menu: (x, y) => setMenu({ x, y }),
      asset: (href) => assetRef.current(href),
      open: (href) => followRef.current(href, "text"),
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
      else bumpAssets(e.names);
    };
    const offs = [
      listen<{ root: string; event: External }>("external", ({ payload }) => {
        if (payload.root === project.current?.root) onExternal(payload.event);
      }),
      getCurrentWindow().onCloseRequested(async (e) => {
        // 關掉視窗不是結束：收成 Daily，留在螢幕邊上
        e.preventDefault();
        if (project.current?.root === made.current && !editor.current!.text().trim() && !store.current!.slides.length) await closeDoc();
        // 收起來就不留著設置
        setSetting(false);
        await roundRef.current();
      }),
      // 圓裡的紙點了 Daily：先打開它，視窗從圓裡流出來時就是它
      listen("open-daily", () => void openDaily().then(api.whole)),
      // 打開的文件在別的資料夾裡，左邊跟著換過去
      listen("library", () => void refreshTree()),
      listen("go-back", () => asking() || void goBackRef.current()),
      // 選單列的「設置」
      listen("settings", () => asking() || setSetting(true)),
      listen("quit", async () => {
        // 存不進去就打開視窗說明，不會丟掉
        if (!(await settle()) || !(await everyoneSaved())) return void (await api.whole());
        const p = project.current;
        if (p && p.root === made.current) await api.dropEmpty(p.root).catch(() => {});
        await api.quit();
      }),
    ];
    const blur = () => {
      void project.current?.main.flush();
      void project.current?.slides.flush();
    };
    addEventListener("blur", blur);
    addEventListener("focus", glanceTree);
    void (async () => {
      await leaving.saved;
      // 重新打開時回到剛才那一份，不是啟動時指定的那一份
      const path = again ? null : await api.initialPath();
      // 資料夾再大也不擋著文件打開
      const listed = refreshTree();
      if (path) {
        await (isDocument(path) && !/\.md$/i.test(path) ? importAs([path]) : openPath(path));
      } else {
        const last = localStorage.getItem(LAST);
        const opened = last ? await openPath(last) : false;
        if (!opened) {
          const fallback = firstFile(await listed);
          if (fallback) await openPath(fallback);
        }
      }
      setReady(true);
      if (again) setNotice(say.reopened);
    })();
    return () => {
      removeEventListener("blur", blur);
      removeEventListener("focus", glanceTree);
      offs.forEach((p) => void p.then((off) => off()));
      // 畫面出錯被拿掉時也走這裡：寫到一半的先存；和磁碟衝突存不進去的，留成一個版本
      const p = project.current;
      const [main, deck] = [editor.current!.text(), store.current!.text()];
      leaving.saved = settle().then(async (ok) => void (ok || !p || (await api.keep(p.root, main, deck || null, "")))).catch(() => {});
      clearTimeout(analyzeTimer.current);
      editor.current?.destroy();
    };
  }, [closeDoc, fail, glanceTree, importAs, openDaily, openPath, refreshTree, settle]);

  const newPage = (after: string | null, page?: Partial<Slide>) =>
    setCurrent(store.current!.insert([page ?? (store.current!.slides.length ? {} : { layout: "cover", valign: "middle" })], after ?? undefined));
  const busy = !!(importing || eaten || presenting);
  const dropping = useFileDrop({ takeFiles, busy, small });
  const writeDraft = () => {
    editor.current!.replace(draftOf(store.current!.slides), true);
  };

  /** 正在匯入、放映或選檔案時不打斷，也不留到之後才跳出來 */
  const occupied = busy || !!browsing;
  useEffect(() => { if (occupied) setSetting(false); }, [occupied, setting]);
  useEffect(() => { if (small) setSetting(false); }, [small]);
  const { summon, able, box } = useSummon({ ...desk, busy: occupied || small || setting, setNotice });
  const showing = setting && ready && !small && !occupied;
  const item = beside?.items[beside.at];
  const labels = useMemo(
    () => beside?.items.map((x, i) => (beside.version || isVersion(x.name) ? x.name : telling([...beside.items.map((y) => y.text), editor.current!.text()], i) || x.name)),
    [beside, speaking],
  );
  const sideAsset = useImages(item?.images, asset);

  const toggle = (k: Side) => {
    // 以前的樣子只在「回到之前」裡看；匯入時留在旁邊的稿子則一直在
    if (beside?.before) forget();
    if (beside?.version) setBeside(null);
    setSide(side === k ? null : k);
    // 剛改完名字就按了別處：游標回正文
    requestAnimationFrame(() => document.activeElement === document.body && editor.current?.focus());
  };
  // 右邊或左側開了或收了：正在寫的那一行不動
  const shape = `${!!project.current}:${treeOpen}:${side}:${!!beside}`;
  const here = useRef(0);
  useLayoutEffect(() => {
    if (!project.current) return;
    if (here.current === visit) return editor.current?.hold();
    here.current = visit;
    editor.current?.arrive();
  }, [shape, visit]);
  // 匯入完接著寫
  const importedOnce = useRef(false);
  useEffect(() => {
    if (importing) importedOnce.current = true;
    else if (importedOnce.current) {
      importedOnce.current = false;
      if (document.activeElement === document.body) editor.current?.focus();
    }
  }, [importing]);
  const p = project.current;
  const onDaily = !!p && p.root === dailyRoot;
  const sessions = p ? [p.main, p.slides] : [];
  const worst = (["conflict", "error", "dirty"] as const).find((k) => sessions.some((s) => s.state === k)) ?? "saved";
  const title = p ? titleOf(editor.current!.text().slice(0, 6000)) || store.current!.slides[0]?.title.trim() || p.name : "";
  const lang = useMemo(
    () => ((t) => (/[\u3400-\u9fff]/.test(t) ? langOf(t) : undefined))(analysis.text.length > 2000 ? analysis.text.slice(0, 20000) : analysis.text + store.current!.text()),
    [analysis],
  );

  const marks = useMemo(() => store.current!.style.marks, [store.current!.deck?.style]);

  /** ⌘D：到 Daily，再按一次回來 */
  const pad = useRef<PadHandle>(null);
  const hop = () => {
    if (small || setting) return;
    if (!p) return void openDaily();
    if (onDaily) return void leaveDaily();
    if (side !== "daily") return toggle("daily");
    if (!document.activeElement?.closest(".days")) return pad.current?.focus();
    toggle("daily");
    editor.current!.focus();
  };
  const hopRef = useRef(hop);
  hopRef.current = hop;
  useKeys({
    ...desk, side, setSide, beside, setBeside, small, setting, presenting, settle, choose, setCurrent, setPresenting, toggleTree,
    openSettings: () => asking() || setSetting(true),
    importing: !!importing, menu: !!menu, peek: !!peek, browsing: !!browsing, hop: hopRef, summon,
  });
  useEffect(() => {
    const off = listen("daily-key", () => hopRef.current());
    return () => void off.then((f) => f());
  }, []);
  /** 設置開著時放進它裡面，才看得清楚也按得到 */
  const notices = (
    <Notices
      sessions={sessions}
      slidesError={slidesError}
      notice={notice}
      undo={undo}
      dismiss={() => setNotice("")}
      exported={exported}
      shut={() => setExported(null)}
      fail={fail}
    />
  );
  return (
    <Marks value={marks}>
    <div className="app" data-daily={onDaily || undefined} data-dropping={dropping || undefined} inert={small} style={small ? size.current : undefined}>
      <Header
        side={p ? side : null}
        treeOpen={treeOpen}
        toggleTree={toggleTree}
        doc={p && {
          root: p.root, title, isNote: !!p.isNote, stats: analysis.stats, state: worst, onDaily, toggle,
          rename: (name) => (p.isNote ? void renameInTree(p.root, name) : editor.current!.rename(name)),
          done: () => editor.current!.focus(),
          round: () => void round(),
          present: store.current!.slides.length ? () => setPresenting(true) : null,
          plugin: plugin?.name(),
          newPage: () => newPage(current ?? store.current!.slides[0]?.id ?? null),
          exporting: {
            name: title.replace(/[\\/:*?"<>|]/g, " ").slice(0, 60).trim() || p.name,
            text: () => editor.current!.text(),
            slides: store.current!.slides,
            style: () => editor.current!.style(),
            settle, notify: setNotice, exported: setExported,
            more: () => moreExports({ root: p.root }, fail), go: reveal,
          },
        }}
      />
      {!showing && notices}
      <main lang={lang}>
        {treeOpen && (
          <Tree folders={folders} nodes={treeNodes} active={p?.root ?? null} revision={treeRev} open={openInTree}
            refresh={refreshTree} newNote={createDoc} newFolder={createSubfolder}
            daily={dailyRoot} openDaily={openDaily} openKept={openKept} goBack={goBack} keepVersion={keepVersion} duplicate={duplicateInTree}
            rename={renameInTree} trash={trashInTree} compare={comparePaths} mergeInto={mergeIntoCurrent} mergeNew={mergeIntoNew}
            openFolder={choose} createFolder={openCreateFolder} fail={fail} />
        )}
        {treeOpen && <Edge which="tree" side="right" />}
        <div className="editor" ref={host} hidden={!p}>
          <Edge which="page" side="left" />
          <Edge which="page" side="right" />
        </div>
        {!p && ready && (
          <div className="workspace-empty">
            <p>{say.emptyFolder}</p>
            <div>
              <button className="primary" onClick={() => void createDoc()}>{say.newNote}</button>
              <button onClick={() => setBrowsing("file")}>{say.import}</button>
              <button onClick={() => void choose()}>{say.openFolder}</button>
            </div>
          </div>
        )}
        {p && side === "slides" && (
          <Slides key={`slides:${p.root}`} store={store.current!} editor={editor.current!} analysis={analysis} asset={asset}
            current={current} select={setCurrent} newPage={newPage} pickImages={pickImages} saveImages={saveImages} follow={(href) => follow(href)} fail={fail} />
        )}
        {p && item && (side === null || (side === "history" && beside!.version)) && (
          <Reading beside={beside!} item={item} labels={labels!} version={side === "history" ? beside!.version : undefined}
            closable={side !== "history"} revision={revision} editor={editor.current!} deck={store.current!.text()}
            asset={sideAsset} show={setBeside} shut={() => (forget(), setBeside(null))}
            select={(i) => void openVersion(i)} restore={(id, mainOnly) => void restore(id, mainOnly)} swap={() => void swap()} fail={fail} />
        )}
        {p && side === "plugin" && plugin && <><Edge which="aside" side="left" /><plugin.View go={link} notify={setNotice} fail={fail} close={() => setSide(null)} /></>}
        {p && side === "daily" && !small && (
          <Days key={`daily:${p.root}`} editor={editor.current!} pad={pad} open={() => void openDaily()} round={() => void round()} fail={fail} />
        )}
        {p && side === "history" && !beside?.version && <History key={`history:${p.root}`} revision={revision} select={(i) => void openVersion(i)} shut={() => (setSide(null), editor.current!.focus())} fail={fail} />}
      </main>
      {p && importing && (
        <Import key={p.root} {...importing} main={editor.current!.text()} close={() => void cancelImport()} done={(...a) => void imported(...a).catch(fail)} />
      )}
      {p && menu && <TextMenu at={menu} editor={editor.current!} picture={insertPicture} goBack={() => void goBack()} ask={able ? summon : undefined} close={closeMenu} fail={fail} />}
      {box}
      {showing && (
        <Settings close={() => setSetting(false)} moveDaily={moveDaily} notices={notices} fail={fail}
          tools={p && { asset, settle, startImport: () => void startImport(), draft: store.current!.slides.length && !editor.current!.text().trim() ? writeDraft : null, notify: setNotice }} />
      )}
      {browsing && (
        <Browse want={browsing} from={(folders.find((f) => f.current && !f.missing) ?? folders[0])?.path.replace(/[\\/][^\\/]+$/, "") || "/"}
          close={() => setBrowsing(null)} folder={(path) => void openFolder(path)} file={(paths) => void importFiles(paths)} create={newFolder} system={() => void bySystem()} />
      )}
      {eaten && <Devour noise={eaten} done={() => setEaten(null)} />}
      {presenting && (
        <Present lang={lang} slides={store.current!.slides} current={current} asset={asset} select={setCurrent} follow={follow} close={() => setPresenting(false)} paused={peek !== null} />
      )}
      {peek && <Peek blocks={peek} asset={asset} follow={follow} close={closePeek} />}
    </div>
    {small && ready && <Mini grow={() => void grow()} round={() => void round()} open={() => void grow().then(() => openDaily())} />}
    </Marks>
  );
}
