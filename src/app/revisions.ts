import { useCallback, useRef } from "react";
import { api, type HistoryItem, type Snapshot } from "../shared/api";
import { say } from "../shared/language";
import { bring } from "../versions/Beside";
import { nameOf } from "../versions/History";
import type { Showing } from "../versions/Reading";
import type { Desk, Fail, Notify } from "./desk";
import type { Side } from "./Header";

type Needs = Desk & {
  beside: Showing | null;
  setBeside: (b: Showing | null | ((b: Showing | null) => Showing | null)) => void;
  setSide: (side: Side) => void;
  openPath: (path: string) => Promise<boolean>;
  refreshTree: () => Promise<unknown>;
  settle: () => Promise<boolean>;
  forget: () => void;
  bump: () => void;
  setNotice: Notify;
  fail: Fail;
};

/** 以前的樣子：留一版、放到旁邊看、還原，和正文對調 */
export function useRevisions({ editor, project, beside, setBeside, setSide, openPath, refreshTree, settle, forget, bump, setNotice, fail }: Needs) {
  /** 現在就留成看得見的一版 */
  const keepVersion = useCallback(async () => {
    if (!(await settle())) return;
    try {
      setNotice((await api.keepVersion()) ? "" : say.nothingNew);
      await refreshTree();
      bump();
    } catch (e) {
      fail(e);
    }
  }, [fail, refreshTree, setNotice, settle]);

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

  const openVersion = useCallback(async (item: HistoryItem) => {
    if (!(await settle())) return;
    try {
      const v = await api.historyCompare(item.id);
      setBeside({ version: item.id, at: 0, tab: v.slides_changed && !v.main_changed ? "slides" : "doc", items: [{ id: item.id, name: nameOf(item), text: v.main_then, slides: v.slides_changed ? v.slides_then : undefined }] });
    } catch (e) {
      fail(e);
    }
  }, [fail, settle]);

  /** 左邊文件底下的一版。內容沒被改過的連投影片一起看，也能還原；改過的就是一份參考 */
  const openKept = useCallback(async (doc: string, path: string) => {
    if (project.current?.root !== doc && !(await openPath(doc))) return;
    forget();
    try {
      const { id, text } = await api.versionAt(path);
      const item = id && (await api.history()).find((i) => i.id === id);
      if (item) return setSide("history"), await openVersion(item);
      setBeside({ items: [{ id: path, name: path.split(/[\\/]/).pop()!.replace(/\.md$/i, ""), text }], at: 0 });
      setSide(null);
    } catch (e) {
      fail(e);
    }
  }, [fail, forget, openPath, openVersion]);

  /** 「回到之前」：這份文件以前的每一刻 */
  const goBack = useCallback(async (doc?: string) => {
    if (doc && project.current?.root !== doc && !(await openPath(doc))) return;
    if (!project.current) return;
    forget();
    setBeside(null);
    setSide("history");
  }, [forget, openPath]);

  /** 選錯主稿時對調：旁邊這份成為正文，原本的正文放到旁邊 */
  const swap = async () => {
    if (!beside || !(await settle())) return;
    try {
      const item = beside.items[beside.at];
      const mine = editor.current!.text();
      const text = await bring(item.text, item.images);
      await api.snapshot();
      editor.current!.replace(text, true);
      const items = beside.items.with(beside.at, { ...item, id: `${item.id}*`, text: mine });
      setBeside({ ...beside, items });
      setNotice("");
      bump();
    } catch (e) {
      fail(e);
    }
  };

  return { keepVersion, restore, openVersion, openKept, goBack, swap };
}
