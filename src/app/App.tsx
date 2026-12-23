import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, assetUrl, DOCUMENTS, isDocument, type Analysis, type Block, type External, type HistoryItem, type Library, type Noise, type Snapshot, type Wrote } from "../shared/api";
import { telling } from "../shared/arrange";
import { Browse, type Wanted } from "../home/Browse";
import { bring, useImages, type Reference } from "../versions/Beside";
import { TextMenu } from "../editor/TextMenu";
import { Marks } from "../slides/SlideView";
import { Days } from "../daily/Days";
import { Devour, together } from "../transfer/Devour";
import { cardsOf, DeckStore, draftOf, pageFor, slugOf, type Slide } from "../slides/deck";
import { Editor, type Place } from "../editor/editor";
import { Header, type Side } from "./Header";
import { enter, leave } from "./passage";
import { Notices, FILE } from "./Notices";
import { Peek } from "./Peek";
import { useFileDrop } from "./fileDrop";
import { useGuards } from "./guards";
import { useSmall } from "./small";
import { Reading, type Showing } from "../versions/Reading";
import { History, nameOf } from "../versions/History";
import { Home } from "../home/Home";
import { Import } from "../transfer/Import";
import { Mini } from "../daily/Mini";
import { everyoneSaved, journal } from "../daily/journal";
import type { PadHandle } from "../daily/Pad";
import { weave } from "../shared/weave";
import { today } from "../shared/today";
import { Present } from "../slides/Present";
import { langOf, titleOf } from "../shared/render";
import { Session } from "../shared/session";
import { asking, pick as pickFolder } from "../shared/ask";
import { Settings } from "./Settings";
import { tidyImport } from "../plugins/tidyImport";
import { Slides } from "../slides/Slides";
import { say, useLanguage } from "../shared/language";

const LAST = "last-project";
const ASKED = "import-asked:";
const NOTHING: Analysis & { text: string } = { text: "", blocks: [], stats: { words: 0, minutes: 0 }, links: [] };
const tick = (n: number) => n + 1;

type Project = { root: string; name: string; main: Session; slides: Session };

export function App() {
  const speaking = useLanguage();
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
  const [setting, setSetting] = useState(false);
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
  const [beside, setBeside] = useState<Showing | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [ready, setReady] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [exported, setExported] = useState<{ path: string; note: string } | null>(null);
  /** 剛匯入的檔案裡被丟掉的格式 */
  const [eaten, setEaten] = useState<Noise | null>(null);
  const [peek, setPeek] = useState<Block[] | null>(null);
  const closePeek = useCallback(() => setPeek(null), []);

  const fail = useCallback((e: unknown) => putNotice({ text: String(e), lasting: true }), []);
  const asset = useCallback((href: string) => assetUrl(href, (n) => versions.current.names.get(n) ?? (/^img-[\da-f]{8,}\.\w+$/.test(n) ? 0 : versions.current.base)), [assetRevision]);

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
    editor.current?.untidy();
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
        const item: Reference = { id: s.id, name: say.beforeEdit, text: s.main, slides: deck ? s.slides : undefined };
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

  const openPath = useCallback(
    async (path: string) => {
      if (!(await settle())) return false;
      const trip = project.current ? null : enter(path);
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
        trip?.ready();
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
        trip?.cancel();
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
    const trip = p && leave();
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
    trip?.ready(p!.root);
  }, [fail, forget, loadFolders, settle, setNotice]);

  const { small, size, round, grow } = useSmall({ settle, fail, open: () => !!project.current, back: loadFolders });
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
    if (want === "file") return void (await importFiles((await pickFolder({ multiple: true, title: say.import, filters: DOCUMENTS })) ?? []));
    const path = await pickFolder({ directory: true, title: say.openFolder });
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
        // 關掉視窗不是結束：收成 Daily，留在螢幕邊上
        e.preventDefault();
        if (project.current?.root === made.current && !editor.current!.text().trim() && !store.current!.slides.length) await goHome();
        // 收起來就不留著設置
        setSetting(false);
        await roundRef.current();
      }),
      // 圓裡的紙點了 Daily：先打開它，視窗從圓裡流出來時就是它
      listen("open-daily", () => void openDaily().then(api.whole)),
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
  }, [fail, goHome, importAs, loadFolders, openDaily, openPath, settle]);

  const save = useCallback(
    async (label: string) => {
      if (!(await settle())) return;
      try {
        setNotice((await api.snapshot(label)) ? "" : say.nothingNew);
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
        setNotice(say.restored, before ? () => void restoreRef.current(before, mainOnly) : undefined);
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
      title: say.chooseImages,
      filters: [{ name: say.images, extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] }],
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
  const takeFiles = async (files: File[]) => {
    const [docs, images] = [files.filter((f) => isDocument(f.name)), files.filter((f) => f.type.startsWith("image/"))];
    const other = files.find((f) => !docs.includes(f) && !images.includes(f));
    if (other) setNotice(/\.(doc|ppt)$/i.test(other.name) ? say.oldFormat(other.name) : say.unreadable(other.name));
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
  const dropping = useFileDrop({ takeFiles, busy, small });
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
    void tidyImport(editor.current!, fresh ? "" : was.join("\n"), setNotice).then((did) => (repin.current = did) && reanalyze(), fail);
    if (fresh) return setNotice(warnings.join("　"));
    const before = (await api.history())[1]?.id;
    setNotice(say.imported, before ? () => void restore(before) : undefined);
  };
  const writeDraft = () => {
    editor.current!.replace(draftOf(store.current!.slides), true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (importing || small || setting) return;
      // Esc 一層一層退：這一版 → 每一版 → 正文
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 && project.current && side === "history" && !menu && !peek && !browsing && !document.querySelector(".cm-search, .popover, .text-menu")) {
        if (beside?.version) setBeside(null);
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
  }, [choose, settle, side, importing, small, setting, beside, menu, peek, browsing]);

  useGuards();

  // ⌘Enter：從這一頁開始放映
  useEffect(() => {
    if (side !== "slides" || presenting || small || importing || setting) return;
    const show = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.isComposing || !store.current!.slides.length) return;
      e.preventDefault();
      e.stopPropagation();
      setPresenting(true);
    };
    addEventListener("keydown", show, true);
    return () => removeEventListener("keydown", show, true);
  }, [side, presenting, small, importing, setting]);

  /** 正在匯入、放映或選檔案時不打斷，也不留到之後才跳出來 */
  const occupied = busy || !!browsing;
  useEffect(() => { if (occupied) setSetting(false); }, [occupied, setting]);
  useEffect(() => { if (small) setSetting(false); }, [small]);
  const showing = setting && ready && !small && !occupied;
  const item = beside?.items[beside.at];
  const labels = useMemo(
    () => beside?.items.map((x, i) => (beside.version ? x.name : telling([...beside.items.map((y) => y.text), editor.current!.text()], i) || x.name)),
    [beside, speaking],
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
        home={ready && !p && {
          folders, loadFolders, fail,
          create: () => setBrowsing("create"),
          daily: () => void openDaily(),
          folder: () => void choose(),
          deck: () => void createDeck(),
          file: () => setBrowsing("file"),
          doc: () => void createDoc(),
        }}
        doc={p && {
          root: p.root, title, stats: analysis.stats, state: worst, onDaily, toggle,
          goHome: () => void goHome(),
          rename: (name) => editor.current!.rename(name),
          done: () => editor.current!.focus(),
          round: () => void round(),
          present: store.current!.slides.length ? () => setPresenting(true) : null,
          newPage: () => newPage(current ?? store.current!.slides[0]?.id ?? null),
          exporting: {
            name: title.replace(/[\\/:*?"<>|]/g, " ").slice(0, 60).trim() || p.name,
            text: () => editor.current!.text(),
            slides: store.current!.slides,
            style: () => editor.current!.style(),
            settle, notify: setNotice, exported: setExported,
          },
        }}
      />
      {!showing && notices}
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
          <Reading
            beside={beside!}
            item={item}
            labels={labels!}
            version={side === "history" ? beside!.version : undefined}
            closable={side !== "history"}
            revision={revision}
            editor={editor.current!}
            deck={store.current!.text()}
            asset={sideAsset}
            show={setBeside}
            shut={() => (forget(), setBeside(null))}
            rename={rename}
            select={(i) => void openVersion(i)}
            restore={(id, mainOnly) => void restore(id, mainOnly)}
            swap={() => void swap()}
            fail={fail}
          />
        )}
        {!p && ready && (
          <Home key={folders.find((f) => f.current)?.path} folder={folders.find((f) => f.current)?.path ?? ""} open={openPath} notify={setNotice} dropping={dropping} />
        )}
        {p && side === "daily" && !small && (
          <Days key={`daily:${p.root}`} editor={editor.current!} pad={pad} open={() => void openDaily()} round={() => void round()} fail={fail} />
        )}
        {p && side === "history" && !beside?.version && <History key={`history:${p.root}`} revision={revision} save={save} select={(i) => void openVersion(i)} fail={fail} />}
      </main>
      {p && importing && (
        <Import key={p.root} {...importing} main={editor.current!.text()} close={() => void cancelImport()} done={(...a) => void imported(...a).catch(fail)} />
      )}
      {p && menu && <TextMenu at={menu} editor={editor.current!} picture={insertPicture} close={closeMenu} fail={fail} />}
      {showing && (
        <Settings
          close={() => setSetting(false)}
          notices={notices}
          fail={fail}
          tools={p && {
            revision, asset, settle,
            startImport: () => void startImport(),
            draft: store.current!.slides.length && !editor.current!.text().trim() ? writeDraft : null,
            changed: bump,
            notify: setNotice,
          }}
        />
      )}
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
      {peek && <Peek blocks={peek} asset={asset} follow={follow} close={closePeek} />}
    </div>
    {small && ready && <Mini grow={() => void grow()} round={() => void round()} open={() => void grow().then(() => openDaily())} />}
    </Marks>
  );
}
