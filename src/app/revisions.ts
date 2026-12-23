import { useCallback, useRef } from "react";
import { api, type HistoryItem, type Snapshot } from "../shared/api";
import { say } from "../shared/language";
import { bring } from "../versions/Beside";
import { nameOf } from "../versions/History";
import type { Showing } from "../versions/Reading";
import type { Desk, Fail, Notify } from "./desk";

type Needs = Desk & {
  beside: Showing | null;
  setBeside: (b: Showing | null | ((b: Showing | null) => Showing | null)) => void;
  settle: () => Promise<boolean>;
  forget: () => void;
  bump: () => void;
  setNotice: Notify;
  fail: Fail;
};

/** 版本：存一版、還原、改名、放到旁邊看，和正文對調 */
export function useRevisions({ editor, project, beside, setBeside, settle, forget, bump, setNotice, fail }: Needs) {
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

  return { save, restore, rename, openVersion, swap };
}
