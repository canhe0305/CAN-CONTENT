import { useCallback, useEffect, useRef, useState } from "react";
import { summoned } from "../plugins";
import { api } from "../shared/api";
import type { Desk, Notify } from "./desk";

type Needs = Desk & {
  /** 正在匯入、放映、設置開著或收成小窗 */
  busy: boolean;
  setNotice: Notify;
};

/** 在正文裡把 Agent 叫出來：用滑鼠選完字就自己出現在下面，也可以按 ⌘J 或右鍵。插件沒打開時一個都不出現 */
export function useSummon({ editor, store, project, busy, setNotice }: Needs) {
  const [open, setOpen] = useState<{ turn: number; quiet: boolean } | null>(null);
  const plugin = summoned();
  const held = useRef(false);
  const hold = useCallback((on: boolean) => void (held.current = on), []);
  const show = (quiet: boolean) => setOpen((was) => (was?.quiet && !quiet ? { ...was, quiet } : { turn: (was?.turn ?? 0) + 1, quiet }));
  const summon = useCallback(() => {
    if (project.current && summoned() && !held.current) show(false);
  }, []);
  const close = useCallback(() => setOpen(null), []);
  const root = project.current?.root;
  useEffect(() => setOpen(null), [root, busy]);

  // 用滑鼠選完才出現
  useEffect(() => {
    const e = editor.current;
    if (!e || !root || busy) return;
    let timer = 0;
    const down = () => clearTimeout(timer);
    const up = (ev: PointerEvent) => {
      if (ev.button !== 0 || !e.scroller.contains(ev.target as Node)) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => summoned() && !held.current && e.selected().trim().length > 1 && show(true), 180);
    };
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up);
    return () => {
      down();
      removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", up);
    };
  }, [root, busy]);

  // 改了什麼在換之前已經看過，這裡只留底；「回到之前」找得到
  const replacing = useCallback(async () => void (await api.keep(project.current!.root, editor.current!.text() || null, store.current!.text() || null, "")), []);

  const box = root && !busy && plugin?.Summon && open && <plugin.Summon key={open.turn} editor={editor.current!} quiet={open.quiet} hold={hold} replacing={replacing} notify={setNotice} close={close} />;
  return { summon, able: !!plugin?.Summon, box };
}
