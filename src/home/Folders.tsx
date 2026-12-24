import { useCallback, useState } from "react";
import { api, type Library } from "../shared/api";
import { Popup, type Point } from "../shared/Popup";
import { say } from "../shared/language";

type Props = {
  folders: Library[];
  /** 換了資料夾 */
  changed: () => Promise<unknown>;
  openFolder: () => void;
  create: () => void;
  fail: (e: unknown) => void;
};

/** 目前的資料夾；點它可以換一個、打開既有的資料夾／Obsidian 庫，或在任何地方新建一個 */
export function Folders({ folders, changed, openFolder, create, fail }: Props) {
  const [at, setAt] = useState<Point | null>(null);
  const close = useCallback(() => setAt(null), []);
  const now = folders.find((f) => f.current);
  // 預設的資料夾和 App 同名，不重複寫
  const nameOf = (f: Library) => (f === folders[0] ? say.documents : f.name);
  const run = async (act: () => Promise<unknown>, stay = false) => {
    if (!stay) close();
    try {
      await act();
      await changed();
    } catch (e) {
      fail(e);
    }
  };
  if (!now) return null;
  return (
    <>
      <button
        className="folder"
        aria-haspopup="menu"
        aria-expanded={!!at}
        title={now.path}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.bottom + 6 });
        }}
      >
        {nameOf(now)}
        <span aria-hidden="true">⌄</span>
      </button>
      {at && (
        <Popup narrow at={at} label={say.folder} close={close}>
          {folders.map((f, i) => (
            <div key={f.path} className="folder-row">
              <button role="menuitem" title={f.path} disabled={f.missing} data-on={f.current || undefined} onClick={() => void run(() => api.enterLibrary(f.path))}>
                {nameOf(f)}
              </button>
              {i > 0 && (
                <button aria-label={say.takeAway} title={say.takeAwayHint} onClick={() => void run(() => api.leaveLibrary(f.path), true)}>
                  ✕
                </button>
              )}
            </div>
          ))}
          <button role="menuitem" className="folder-new" onClick={() => (close(), openFolder())}>{say.openFolder}</button>
          <button role="menuitem" onClick={() => (close(), create())}>{say.newFolderMenu}</button>
          {!now.missing && <button role="menuitem" onClick={() => void run(() => api.reveal(now.path))}>{say.showInFinder}</button>}
        </Popup>
      )}
    </>
  );
}
