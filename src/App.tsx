import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, assetUrl, DOCUMENTS, isDocument, type Analysis, type Block, type External, type HistoryItem, type Library, type Noise, type Snapshot, type Wrote } from "./api";
import { telling } from "./arrange";
import { Browse, type Wanted } from "./Browse";
import { Beside, bring, useImages, type Reference } from "./Beside";
import { TextMenu } from "./TextMenu";
import { Marks } from "./SlideView";
import { Days } from "./Days";
import { Devour, together } from "./Devour";
import { cardsOf, DeckStore, draftOf, pageFor, slugOf, type Slide } from "./deck";
import { Editor, type Place } from "./editor";
import { Folders } from "./Folders";
import { ExportMenu } from "./ExportMenu";
import { History, nameOf, Version } from "./History";
import { Home } from "./Home";
import { Import } from "./Import";
import { docked } from "./dock";
import { Mini, Round } from "./Mini";
import { journal } from "./journal";
import type { PadHandle } from "./Pad";
import { weave } from "./weave";
import { Title } from "./Title";
import { today } from "./today";
import { Present } from "./Present";
import { langOf, renderMarkdown, titleOf } from "./render";
import { Session } from "./session";
import { Settings } from "./Settings";
import { Slides } from "./Slides";

const LAST = "last-project";
const ASKED = "import-asked:";
const STATE_TEXT = { saved: "", dirty: "儲存中", conflict: "未儲存", error: "儲存失敗" };
const FILE = { main: "main.md", slides: "slides.json" };
const NOTHING: Analysis & { text: string } = { text: "", blocks: [], stats: { words: 0, minutes: 0 }, links: [] };
/** 比這更窄就是 mini */
const SMALL = 640;
const tick = (n: number) => n + 1;

type Project = { root: string; name: string; main: Session; slides: Session };
/** 正文右邊放什麼；一次只有一樣 */
type Side = "slides" | "daily" | "history" | "settings" | null;

export function App() {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor>(null);
  const project = useRef<Project>(null);
  /** 這次由 App 建立的資料夾；什麼都沒寫就離開時收回 */
  const made = useRef<string>(null);
  const [, redraw] = useReducer(tick, 0);
  const [analysis, setAnalysis] = useState(NOTHING);
  const [{ text: notice, undo, lasting }, putNotice] = useState<{ text: string; undo?: () => void; lasting?: boolean }>({ text: "" });
  const setNotice = useCallback((text: string, undo?: () => void) => putNotice({ text, undo }), []);
  const [folders, setFolders] = useState<Library[]>([]);
  const [slidesError, setSlidesError] = useState(false);
  const [side, setSide] = useState<Side>(null);
  const [importing, setImporting] = useState<{ paths: string[]; fresh?: boolean; auto?: boolean } | null>(null);
  const [revision, bump] = useReducer(tick, 0);
  /** 每張圖各有版本：多一張圖時，其他的不重新載入 */
  const versions = useRef({ base: 0, names: new Map<string, number>() });
  const [assetRevision, seeAssets] = useReducer(tick, 0);
  const bumpAssets = useCallback((names?: string[]) => {
    const now = Date.now();
    if (!names) versions.current = { base: now, names: new Map() };
    else {
      // 名字取自內容的圖不會變，除非之前缺了現在才有
      const broken = [...document.images].filter((i) => i.complete && !i.naturalWidth).map((i) => decodeURIComponent(i.src));
      const stale = names.filter((n) => !/^img-[\da-f]{8,}\.\w+$/.test(n) || broken.some((src) => src.includes(n)));
      if (!stale.length) return;
      for (const n of stale) versions.current.names.set(n, now);
    }
    seeAssets();
  }, []);
  /** 放在旁邊參考的內容；version 有值代表是以前的版本 */
  const [beside, setBeside] = useState<{ items: Reference[]; at: number; version?: string; before?: boolean; tab?: "doc" | "slides" } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [ready, setReady] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [exported, setExported] = useState<{ path: string; note: string } | null>(null);
  /** 剛匯入的檔案裡被丟掉的格式 */
  const [eaten, setEaten] = useState<Noise | null>(null);
  const [peek, setPeek] = useState<Block[] | null>(null);

  const fail = useCallback((e: unknown) => putNotice({ text: String(e), lasting: true }), []);
  const asset = useCallback((href: string) => assetUrl(href, (n) => versions.current.names.get(n) ?? (/^img-[\da-f]{8,}\.\w+$/.test(n) ? 0 : versions.current.base)), [assetRevision]);

  const keepStyleRef = useRef(() => {});
  const analyzeTimer = useRef(0);
  const analyzeSeq = useRef(0);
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

  const wroteRef = useRef(() => {});
  const store = useRef<DeckStore>(null);
  store.current ??= new DeckStore(
    () => project.current?.name ?? "",
    () => (wroteRef.current(), project.current?.slides.edited()),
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

  /** 別的程式（例如 Gemini）開始改之前的內容。作者自己動筆或看完關掉後，下一次改動另起一份 */
  const since = useRef<{ main: string; slides: string; id?: string } | null>(null);
  const noticing = useRef(0);
  const forget = useCallback(() => {
    clearTimeout(noticing.current);
    noticing.current = 0;
    since.current = null;
  }, []);
  /** 工具常常連續改好幾次，等它停下來才顯示 */
  const outside = useCallback(() => {
    since.current ??= { main: editor.current!.text(), slides: store.current!.text() };
    clearTimeout(noticing.current);
    noticing.current = window.setTimeout(async () => {
      noticing.current = 0;
      const [s, p] = [since.current, project.current];
      if (!s || !p) return;
      const [main, deck] = [s.main !== editor.current!.text(), s.slides !== store.current!.text()];
      if (!main && !deck) return setBeside((b) => (b?.before ? null : b));
      try {
        s.id ??= await api.keep(p.root, s.main || null, s.slides || null, "");
        if (since.current !== s || project.current !== p) return bump();
        const item: Reference = { id: s.id, name: "修改前", text: s.main, slides: deck ? s.slides : undefined };
        setBeside((b) => ({ version: s.id, before: true, at: 0, tab: b?.version === s.id && b?.before && (b.tab === "slides" ? deck : main) ? b.tab : main ? "doc" : "slides", items: [item] }));
        setSide(null);
        bump();
      } catch (e) {
        fail(e);
      }
    }, 500);
  }, [fail]);
  /** 作者自己動筆了 */
  wroteRef.current = () => void (noticing.current || (since.current = null));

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
        s.state === "conflict" ? `請先處理 ${FILE[s.doc]} 的外部修改` : `${FILE[s.doc]} 儲存失敗：${s.error}`,
      );
      return false;
    }
    if (await journal.flush()) return true;
    setNotice(`Daily 儲存失敗：${journal.error}`);
    return false;
  }, []);

  const [visit, arriving] = useReducer(tick, 0);
  const dailyAt = useRef("");
  /** 每份文件離開時在哪裡 */
  const places = useRef(new Map<string, Place>());
  const leavePlace = () => void (project.current && places.current.set(project.current.root, editor.current!.place()));

  const openPath = useCallback(
    async (path: string) => {
      if (!(await settle())) return false;
      try {
        const snap = await api.open(path);
        forget();
        leavePlace();
        project.current?.main.dispose();
        project.current?.slides.dispose();
        editor.current!.reset(snap.main.text ?? "", places.current.get(snap.root));
        store.current!.replace(snap.slides.text ?? "");
        project.current = {
          root: snap.root,
          name: snap.name,
          main: new Session(snap.root, "main", snap.main, editor.current!, changed, outside, {
            // Daily 開在正文時，別的視窗也還在往裡面寫
            merge: snap.root === dailyAt.current ? (base, theirs) => editor.current!.absorb(weave(base, editor.current!.text(), theirs)) : undefined,
          }),
          slides: new Session(snap.root, "slides", snap.slides, store.current!, changed, outside),
        };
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
        // 只有還沒整理過的資料夾才主動詢問，而且只問一次
        if (snap.main.text === null && snap.slides.sha === null && !localStorage.getItem(ASKED + snap.root)) {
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

  /** Daily 是一份文件；知道是哪一份，才不會在它旁邊再放一次 */
  const [dailyRoot, putDailyRoot] = useState("");
  const setDailyRoot = (root: string) => putDailyRoot((dailyAt.current = root));
  useEffect(() => void api.daily().then((d) => setDailyRoot(d.root), () => {}), []);
  const openDaily = useCallback(async () => {
    try {
      if (!(await settle())) return;
      const root = await api.dailyOpen(today());
      setDailyRoot(root);
      await openPath(root);
      if (project.current?.root === root) editor.current?.toEnd();
    } catch (e) {
      fail(e);
    }
  }, [fail, openPath, settle]);

  const loadFolders = useCallback(() => api.libraries().then(setFolders, fail), [fail]);
  const goHome = useCallback(async () => {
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
    await loadFolders();
    redraw();
  }, [fail, forget, loadFolders, settle, setNotice]);

  /** 視窗縮到很小就是 mini：浮在最上層，只收東西。原本的畫面維持原來的大小，放大時一切還在原位 */
  const [small, setSmall] = useState(innerWidth < SMALL);
  const size = useRef({ width: 1200, height: 800 });
  useLayoutEffect(() => {
    const fit = () => {
      if (innerWidth >= SMALL) size.current = { width: innerWidth, height: innerHeight };
      setSmall(innerWidth < SMALL);
    };
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, []);
  const wasSmall = useRef(false);
  useEffect(() => {
    if (small === wasSmall.current) return;
    wasSmall.current = small;
    void api.float(small).catch(fail);
    if (!small && !project.current) void loadFolders();
  }, [small, fail, loadFolders]);
  /** 小紙是從圓打開的：看完去做別的事，它就回到圓 */
  const fromBall = useRef(false);
  const grow = () => ((fromBall.current = false), api.grow().catch(fail));
  useEffect(() => {
    // 開著的正好是 Daily，而它在別處被寫了
    const off = listen<Wrote>("daily", ({ payload: d }) => {
      const p = project.current;
      if (p?.root === d.root) void p.main.sync(api.daily, d.sha).catch(fail);
    });
    void api.hotkey().then((ok) => ok || setNotice("⌥D 已經被別的程式用掉"), () => {});
    return () => void off.then((f) => f());
  }, []);
  const rounding = useRef(false);
  const round = async (quiet = false) => {
    if (rounding.current) return;
    rounding.current = true;
    try {
      if (!project.current || (await settle())) {
        fromBall.current = true;
        await api.ball(true, docked());
      } else if (!quiet) await grow();
    } catch (e) {
      fail(e);
    } finally {
      rounding.current = false;
    }
  };
  const roundRef = useRef(round);
  roundRef.current = round;
  useEffect(() => {
    if (!small) return;
    const leave = () => fromBall.current && void roundRef.current(true);
    addEventListener("blur", leave);
    return () => removeEventListener("blur", leave);
  }, [small]);
  /** 正在選位置 */
  const [browsing, setBrowsing] = useState<Wanted | null>(null);
  const choose = useCallback(() => setBrowsing("folder"), []);
  /** 裝文件的資料夾就換過去；本身是一份文件就打開它 */
  const openFolder = useCallback(async (path: string) => {
    setBrowsing(null);
    try {
      if (!(await api.isLibrary(path))) return void (await openPath(path));
      await api.enterLibrary(path);
      await (project.current ? goHome() : loadFolders());
    } catch (e) {
      fail(e);
    }
  }, [fail, goHome, loadFolders, openPath]);
  const newFolder = async (parent: string, name: string) => {
    await api.newLibrary(parent, name);
    setBrowsing(null);
    await (project.current ? goHome() : loadFolders());
  };

  const create = useCallback(
    async (name = "") => {
      try {
        if (!(await openPath(await api.create(name)))) return false;
        made.current = project.current!.root;
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [fail, openPath],
  );
  const createDoc = async () => {
    if (await create()) editor.current!.goToLine(1);
  };
  const createDeck = async () => {
    if (!(await create())) return;
    setCurrent(store.current!.insert([{ layout: "cover", valign: "middle" }]));
    setSide("slides");
  };
  /** 匯入成一份新的文件，不併進任何現有的 */
  const importAs = useCallback(
    async (paths: string[]) => {
      const name = paths[0].split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");
      if (await create(name)) setImporting({ paths, fresh: true, auto: true });
    },
    [create],
  );
  const importFiles = async (paths: string[]) => {
    setBrowsing(null);
    if (paths.length) await importAs(paths);
  };
  /** 系統的視窗：可以一次選好幾個檔案 */
  const bySystem = async () => {
    const want = browsing;
    setBrowsing(null);
    if (want === "file") return void (await importFiles((await pickFolder({ multiple: true, title: "匯入", filters: DOCUMENTS })) ?? []));
    const path = await pickFolder({ directory: true, title: "開啟資料夾" });
    if (path) await openFolder(path);
  };
  const cancelImport = async () => {
    if (importing?.fresh) await goHome();
    else setImporting(null);
  };

  const reveal = useCallback((line: number) => {
    requestAnimationFrame(() => editor.current!.goToLine(line));
  }, []);

  /** 全應用唯一的連結規則：#slug 先找投影頁，找不到再看正文；其餘交給系統瀏覽器 */
  const follow = (href: string, from: "text" | "slides" = "slides") => {
    if (!href.startsWith("#")) return void api.openLink(href).catch(fail);
    const slug = slugOf(href);
    const at = analysis.blocks.findIndex((b) => b.heading?.slug === slug);
    if (from === "text") {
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
      edited: () => {
        unsaved.current = true;
        wroteRef.current();
        project.current?.main.edited();
      },
      inked: () => keepStyleRef.current(),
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
        if (!(await settle())) return e.preventDefault();
        const p = project.current;
        if (p && p.root === made.current) await api.dropEmpty(p.root).catch(() => {});
      }),
    ];
    const blur = () => {
      void project.current?.main.flush();
      void project.current?.slides.flush();
    };
    addEventListener("blur", blur);
    void (async () => {
      const path = await api.initialPath();
      // 首頁出現以前用過的那一份
      const last = localStorage.getItem(LAST);
      if (last) await api.remember(last).then(() => localStorage.removeItem(LAST), fail);
      // 有指定的文件就不必等資料夾清單；首頁則等它，免得畫兩次
      const folders = loadFolders();
      if (!path) await folders;
      if (path) await (isDocument(path) ? importAs([path]) : openPath(path));
      setReady(true);
    })();
    return () => {
      removeEventListener("blur", blur);
      offs.forEach((p) => void p.then((off) => off()));
      editor.current?.destroy();
    };
  }, [fail, importAs, loadFolders, openPath, settle]);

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
        forget();
        setBeside((b) => (b?.before ? null : b));
        editor.current!.focus();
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

  const rename = async (id: string, label: string) => {
    try {
      await api.renameVersion(id, label);
      const item = (await api.history()).find((i) => i.id === id);
      if (item) setBeside((b) => (b?.version === id && !b.before ? { ...b, items: b.items.map((x) => ({ ...x, name: nameOf(item) })) } : b));
      bump();
    } catch (e) {
      fail(e);
    }
  };

  const openVersion = async (item: HistoryItem) => {
    if (!(await settle())) return;
    try {
      const v = await api.historyCompare(item.id);
      setBeside({ version: item.id, at: 0, tab: v.slides_changed && !v.main_changed ? "slides" : "doc", items: [{ id: item.id, name: nameOf(item), text: v.main_then, slides: v.slides_changed ? v.slides_then : undefined }] });
    } catch (e) {
      fail(e);
    }
  };
  /** 圖片存進 _assets；存不了的說明原因，其餘照常 */
  const keepImages = async <T,>(list: T[], save: (x: T) => Promise<string>) => {
    const names: string[] = [];
    for (const x of list) {
      try {
        names.push(await save(x));
      } catch (e) {
        fail(e);
      }
    }
    return names;
  };
  const pickImages = async () => {
    const paths = await pickFolder({
      multiple: true,
      title: "選擇圖片",
      filters: [{ name: "圖片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] }],
    });
    return keepImages(paths ?? [], api.importFile);
  };
  const saveImages = (files: File[]) => keepImages(files, async (f) => api.importBytes(new Uint8Array(await f.arrayBuffer())));
  const insertPicture = async () => editor.current!.addPictures(await pickImages());
  const newPage = (after: string | null, page?: Partial<Slide>) =>
    setCurrent(store.current!.insert([page ?? (store.current!.slides.length ? {} : { layout: "cover", valign: "middle" })], after ?? undefined));
  const startImport = async () => {
    if (!(await settle())) return;
    try {
      setImporting({ paths: await api.importScan() });
    } catch (e) {
      fail(e);
    }
  };
  /** 扔進視窗的檔案：首頁上成為新文件，打開的文件則併進去。圖片在這裡只處理沒有落在正文或投影片上的 */
  const [dropping, setDropping] = useState(false);
  const takeFiles = async (files: File[]) => {
    const [docs, images] = [files.filter((f) => isDocument(f.name)), files.filter((f) => f.type.startsWith("image/"))];
    const other = files.find((f) => !docs.includes(f) && !images.includes(f));
    if (other) setNotice(/\.(doc|ppt)$/i.test(other.name) ? `${other.name} 是舊格式，請先另存為 .docx 或 .pptx` : `無法解析 ${other.name}`);
    if (!docs.length && !images.length) return;
    try {
      const fresh = !project.current;
      const paths: string[] = [];
      for (const [i, f] of docs.entries()) paths.push(await api.stash(f, i));
      if (fresh && !(await create(docs[0]?.name.replace(/\.[^.]+$/, "") ?? ""))) return;
      if (images.length) editor.current!.addPictures(await saveImages(images));
      if (paths.length && (await settle())) setImporting({ paths, fresh: fresh && !images.length, auto: true });
    } catch (e) {
      fail(e);
    }
  };
  const busy = !!(importing || eaten || presenting);
  const dropRef = useRef({ takeFiles, busy, small });
  dropRef.current = { takeFiles, busy, small };
  useEffect(() => {
    // mini 自己接
    const has = (e: DragEvent) => !dropRef.current.small && !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      setDropping(!dropRef.current.busy && !(e.target as Element).closest?.(".deck, .days"));
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setDropping(false);
    // 有文件時由這裡整批接手；只有圖片時先讓正文與投影片決定放在哪裡
    const first = (e: DragEvent) => {
      setDropping(false);
      // Daily 那一欄自己收
      if (!has(e) || (e.target as Element).closest?.(".days")) return;
      const files = [...e.dataTransfer!.files];
      if (!dropRef.current.busy && files.length && files.every((f) => f.type.startsWith("image/"))) return;
      e.preventDefault();
      e.stopPropagation();
      if (!dropRef.current.busy) void dropRef.current.takeFiles(files);
    };
    const rest = (e: DragEvent) => {
      if (!has(e) || e.defaultPrevented) return;
      e.preventDefault();
      void dropRef.current.takeFiles([...e.dataTransfer!.files]);
    };
    addEventListener("dragover", over);
    addEventListener("dragleave", leave);
    addEventListener("drop", first, true);
    addEventListener("drop", rest);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("dragleave", leave);
      removeEventListener("drop", first, true);
      removeEventListener("drop", rest);
    };
  }, []);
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
  const imported = async (snap: Snapshot, wrote: boolean, items: Reference[], text: string, warnings: string[], noises: Noise[]) => {
    const p = project.current!;
    const fresh = importing?.fresh;
    const was = editor.current!.text().split("\n");
    const pages = store.current!.slides.length;
    p.main.adopt(snap.main.text ?? "", snap.main.sha);
    p.slides.adopt(snap.slides.text ?? "", snap.slides.sha);
    setImporting(null);
    setEaten(together(noises));
    setBeside(items.length ? { items, at: 0 } : null);
    if (items.length) setSide(null);
    else if (store.current!.slides.length > pages) setSide("slides");
    setCurrent(store.current!.slides[pages]?.id ?? null);
    bumpAssets();
    bump();
    if (!wrote) return;
    // 帶到剛匯入的地方，不必自己去找
    const now = text.split("\n");
    const at = now.findIndex((l, i) => l !== was[i] && l.trim());
    if (at >= 0) reveal(fresh ? 1 : at + 1);
    if (fresh) return setNotice(warnings.join("　"));
    const before = (await api.history())[1]?.id;
    setNotice("已匯入", before ? () => void restore(before) : undefined);
  };
  const writeDraft = () => {
    editor.current!.replace(draftOf(store.current!.slides), true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (importing || small) return;
      // Esc 一層一層退：這一版 → 每一版 → 正文
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 && project.current && (side === "history" || side === "settings") && !menu && !peek && !browsing && !document.querySelector(".cm-search, .popover, .text-menu")) {
        if (beside?.version && side === "history") setBeside(null);
        else setSide(null);
        return editor.current!.focus();
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "s" && !e.shiftKey) void settle();
      else if (key === "o" && !e.shiftKey) void choose();
      else if (key === "d" && !e.shiftKey) hopRef.current();
      else if (key === "z" && side === "slides" && !(e.target as Element).closest?.(".cm-editor"))
        ((id) => id && setCurrent(id))(store.current!.step(e.shiftKey ? "redo" : "undo"));
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [choose, settle, side, importing, small, beside, menu, peek, browsing]);

  useEffect(() => {
    // 按上面的按鈕不會打斷正在寫的游標
    const keep = (e: MouseEvent) => {
      const at = e.target as Element;
      if (document.activeElement?.closest(".cm-editor") && at.closest?.("header button, .page-name button, .history .row, .bar button")) e.preventDefault();
    };
    addEventListener("mousedown", keep);
    // 瀏覽器自己的右鍵選單裡有「重新載入」，不該出現在這裡
    const plain = (e: MouseEvent) => !(e.target as Element).closest?.("input, textarea") && e.preventDefault();
    addEventListener("contextmenu", plain);
    // 焦點離開編輯器後，WebKit 還會把鍵送到留在裡面的選取，字就打進正文；離開就放掉，回來時編輯器自己會還原
    const leave = (e: FocusEvent) => {
      const at = getSelection();
      const from = at?.anchorNode?.parentElement?.closest(".cm-editor");
      if (from && !from.contains(e.target as Node)) at!.removeAllRanges();
    };
    addEventListener("focusin", leave);
    // 不在打字的地方按 Backspace，瀏覽器會當成上一頁
    const back = (e: KeyboardEvent) => e.key === "Backspace" && !(e.target as Element).closest?.("input, textarea, [contenteditable=true]") && e.preventDefault();
    addEventListener("keydown", back);
    return () => {
      removeEventListener("mousedown", keep);
      removeEventListener("contextmenu", plain);
      removeEventListener("focusin", leave);
      removeEventListener("keydown", back);
    };
  }, []);

  // ⌘Enter：從這一頁開始放映
  useEffect(() => {
    if (side !== "slides" || presenting || small || importing) return;
    const show = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.isComposing || !store.current!.slides.length) return;
      e.preventDefault();
      e.stopPropagation();
      setPresenting(true);
    };
    addEventListener("keydown", show, true);
    return () => removeEventListener("keydown", show, true);
  }, [side, presenting, small, importing]);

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

  const item = beside?.items[beside.at];
  const labels = useMemo(
    () => beside?.items.map((x, i) => (beside.version ? x.name : telling([...beside.items.map((y) => y.text), editor.current!.text()], i) || x.name)),
    [beside],
  );
  const sideAsset = useImages(item?.images, asset);

  const toggle = (k: Side) => {
    // 以前的版本只在「版本」裡看；匯入時留在旁邊的稿子則一直在
    if (beside?.before) forget();
    if (beside?.version) setBeside(null);
    setSide(side === k ? null : k);
    // 剛改完名字就按了別處：游標回正文
    requestAnimationFrame(() => document.activeElement === document.body && editor.current?.focus());
  };
  const tab = beside?.tab ?? "doc";
  // 右邊開了或收了：正在寫的那一行不動
  const shape = `${!!project.current}:${side}:${!!beside}`;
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
  // 說完就自己收起來；出錯的留著
  useEffect(() => {
    if (!notice || lasting) return;
    const timer = setTimeout(() => setNotice(""), undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [notice, undo, lasting]);

  const p = project.current;
  const onDaily = !!p && p.root === dailyRoot;
  const sessions = p ? [p.main, p.slides] : [];
  const worst = (["conflict", "error", "dirty"] as const).find((k) => sessions.some((s) => s.state === k)) ?? "saved";
  const { stats } = analysis;
  const title = p ? titleOf(editor.current!.text().slice(0, 6000)) || store.current!.slides[0]?.title.trim() || p.name : "";
  const lang = useMemo(
    () => langOf(analysis.text.length > 2000 ? analysis.text.slice(0, 20000) : analysis.text + store.current!.text()),
    [analysis],
  );

  const marks = useMemo(() => store.current!.style.marks, [store.current!.deck?.style]);

  /** ⌘D：到 Daily，再按一次回來 */
  const pad = useRef<PadHandle>(null);
  const hop = () => {
    if (small) return;
    if (!p) return void openDaily();
    if (onDaily) return void goHome();
    if (side !== "daily") return toggle("daily");
    if (!document.activeElement?.closest(".days")) return pad.current?.focus();
    toggle("daily");
    editor.current!.focus();
  };
  const hopRef = useRef(hop);
  hopRef.current = hop;
  useEffect(() => {
    const off = listen("daily-key", () => hopRef.current());
    return () => void off.then((f) => f());
  }, []);
  const opener = (k: NonNullable<Side>, name: string) => (
    <button aria-pressed={side === k} onClick={() => toggle(k)}>
      {name}
    </button>
  );
  return (
    <Marks value={marks}>
    <div className="app" data-daily={onDaily || undefined} data-dropping={dropping || undefined} inert={small} style={small ? size.current : undefined}>
      {/* 工具和視窗按鈕同一排，空白處可以拖動視窗 */}
      <header data-tauri-drag-region data-side={(p && side) || undefined}>
        {!p && ready && (
          <>
            <div data-tauri-drag-region>
              <Folders folders={folders} changed={loadFolders} create={() => setBrowsing("create")} fail={fail} />
            </div>
            <div data-tauri-drag-region>
              <span className="brand" data-tauri-drag-region>CAN-INPUT</span>
            </div>
            <div data-tauri-drag-region>
              <button onClick={() => void openDaily()}>Daily</button>
              <button onClick={() => void choose()}>開啟資料夾</button>
              <button onClick={() => void createDeck()}>新簡報</button>
              <button onClick={() => setBrowsing("file")}>匯入</button>
              <button className="primary" onClick={() => void createDoc()}>新文件</button>
            </div>
          </>
        )}
        {p && (
          <>
            {/* 正文永遠在左，和它一起用的都在右，一次一樣 */}
            <div data-tauri-drag-region>
              {opener("settings", "設置")}
            </div>
            {/* 名字永遠在視窗正中央；左右的東西掛在它兩邊，不佔位置 */}
            <div className="middle" data-tauri-drag-region>
              <button className="back" title="回首頁" aria-label="回首頁" onClick={() => void goHome()}>‹</button>
              <Title key={p.root} name={title} path={p.root} rename={(name) => editor.current!.rename(name)} done={() => editor.current!.focus()} />
              <span className="tally" data-tauri-drag-region>
              <span className="stats" data-tauri-drag-region title={`約 ${stats.minutes} 分鐘`}>
                {stats.words.toLocaleString()} 字
              </span>
              <span className="state" data-tauri-drag-region data-state={worst} role="status">
                {STATE_TEXT[worst]}
              </span>
              </span>
            </div>
            <div data-tauri-drag-region>
              {side === "slides" && store.current!.slides.length > 0 && (
                <button className="primary" onClick={() => setPresenting(true)}>
                  放映
                </button>
              )}
              {side === "slides" && (
                <button className="outlined new-page" aria-label="新增一頁" onClick={() => newPage(current ?? store.current!.slides[0]?.id ?? null)}>
                  新增一頁
                </button>
              )}
              {opener("history", "版本")}
              {onDaily ? <Round round={() => void round()} /> : opener("daily", "Daily")}
              {opener("slides", "投影片")}
              <ExportMenu
                name={title.replace(/[\\/:*?"<>|]/g, " ").slice(0, 60).trim() || p.name}
                text={() => editor.current!.text()}
                slides={store.current!.slides}
                style={() => editor.current!.style()}
                settle={settle}
                notify={setNotice}
                exported={setExported}
              />
            </div>
          </>
        )}
      </header>
      <div className="notices">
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
      </div>
      <main lang={lang}>
        <div className="editor" ref={host} hidden={!p} />
        {p && side === "slides" && (
          <Slides
            key={`slides:${p.root}`}
            store={store.current!}
            editor={editor.current!}
            analysis={analysis}
            asset={asset}
            current={current}
            select={setCurrent}
            newPage={newPage}
            pickImages={pickImages}
            saveImages={saveImages}
            follow={(href) => follow(href)}
            fail={fail}
          />
        )}
        {p && item && (side === null || (side === "history" && beside!.version)) && (
          <aside className="beside" data-view={tab} aria-label="參考">
            <div className="page-name">
              {side === "history" && beside!.version && (
                <Version id={beside!.version} revision={revision} rename={rename} select={(i) => void openVersion(i)} back={() => setBeside(null)} done={() => editor.current!.focus()} fail={fail} />
              )}
              {!(side === "history" && beside!.version) && beside!.items.map((x, i) => (
                <button key={x.id} aria-pressed={x === item} title={beside!.version ? undefined : x.name} onClick={() => setBeside({ ...beside!, at: i })}>
                  {labels![i]}
                </button>
              ))}
              {item.slides !== undefined &&
                (["doc", "slides"] as const).map((t) => (
                  <button key={t} aria-pressed={tab === t} onClick={() => setBeside({ ...beside!, tab: t })}>
                    {t === "doc" ? "正文" : "投影片"}
                  </button>
                ))}
              <span />
              {beside!.version && (
                <button onClick={() => void restore(beside!.version!, tab === "doc")}>{tab === "doc" ? "還原" : "全部還原"}</button>
              )}
              {!beside!.version && (
                <button aria-label="和正文對調" title="和正文對調" onClick={() => void swap()}>
                  ⇄
                </button>
              )}
              {side !== "history" && (
                <button aria-label="關閉" onClick={() => (forget(), setBeside(null))}>
                  ✕
                </button>
              )}
            </div>
            <Beside
              key={`${item.id}:${tab}`}
              item={item}
              view={tab}
              editor={editor.current!}
              deck={store.current!.text()}
              before={beside!.before}
              lead={!!beside!.version}
              asset={sideAsset}
              fail={fail}
            />
          </aside>
        )}
        {!p && ready && (
          <Home key={folders.find((f) => f.current)?.path} open={openPath} notify={setNotice} dropping={dropping} />
        )}
        {p && side === "daily" && !small && (
          <Days key={`daily:${p.root}`} editor={editor.current!} pad={pad} open={() => void openDaily()} round={() => void round()} fail={fail} />
        )}
        {p && side === "settings" && (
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
        {p && side === "history" && !beside?.version && <History key={`history:${p.root}`} revision={revision} save={save} select={(i) => void openVersion(i)} fail={fail} />}
      </main>
      {p && importing && (
        <Import key={p.root} {...importing} main={editor.current!.text()} close={() => void cancelImport()} done={(...a) => void imported(...a).catch(fail)} />
      )}
      {p && menu && <TextMenu at={menu} editor={editor.current!} picture={insertPicture} close={closeMenu} fail={fail} />}
      {browsing && (
        <Browse
          want={browsing}
          from={(folders.find((f) => f.current && !f.missing) ?? folders[0])?.path.replace(/[\\/][^\\/]+$/, "") || "/"}
          close={() => setBrowsing(null)}
          folder={(path) => void openFolder(path)}
          file={(paths) => void importFiles(paths)}
          create={newFolder}
          system={() => void bySystem()}
        />
      )}
      {eaten && <Devour noise={eaten} done={() => setEaten(null)} />}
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
    {small && ready && <Mini grow={() => void grow()} round={() => void round()} open={() => void grow().then(() => openDaily())} />}
    </Marks>
  );
}
