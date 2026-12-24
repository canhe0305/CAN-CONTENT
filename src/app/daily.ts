import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { everyoneSaved, journal } from "../daily/journal";
import { api } from "../shared/api";
import { say } from "../shared/language";
import { today } from "../shared/today";
import type { Desk, Fail, Notify } from "./desk";

type Needs = Desk & {
  /** 現在的 Daily 是哪一份，開文件時要馬上知道 */
  dailyAt: RefObject<string>;
  settle: () => Promise<boolean>;
  openPath: (path: string) => Promise<boolean>;
  closeDoc: () => Promise<void>;
  refreshTree: () => Promise<unknown>;
  setNotice: Notify;
  fail: Fail;
};

/** Daily 是一份文件：整份打開、回到剛才那一份、換地方放 */
export function useDaily({ editor, project, dailyAt, settle, openPath, closeDoc, refreshTree, setNotice, fail }: Needs) {
  const [dailyRoot, put] = useState("");
  const know = (root: string) => put((dailyAt.current = root));
  useEffect(() => void api.daily().then((d) => know(d.root), () => {}), []);
  /** 打開 Daily 之前在寫哪一份 */
  const came = useRef("");

  const openDaily = useCallback(async () => {
    try {
      if (!(await settle())) return;
      const root = await api.dailyOpen(today());
      know(root);
      const from = project.current?.root;
      if (from && from !== root) came.current = from;
      await openPath(root);
      if (project.current?.root === root) editor.current?.toEnd();
    } catch (e) {
      fail(e);
    }
  }, [fail, openPath, settle]);
  const leaveDaily = async () => void ((came.current && (await openPath(came.current))) || (await closeDoc()));

  /** 每個視窗都存好才搬；正開著的先收起來，搬完再打開 */
  const moveDaily = async (to: string) => {
    if (!(await settle())) return;
    if (!(await everyoneSaved())) return setNotice(say.dailySaveFailed(journal.error));
    const open = project.current?.root === dailyAt.current;
    if (open) await closeDoc();
    try {
      know((await api.dailyMove(to)).root);
    } catch (e) {
      fail(e);
    }
    if (open) await openPath(dailyAt.current);
    await refreshTree();
  };

  return { dailyRoot, openDaily, leaveDaily, moveDaily };
}
