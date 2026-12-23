import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type Entry, type Listing } from "../shared/api";
import { useGrowing } from "../shared/grow";
import { language, say, type Language } from "../shared/language";

/** folder 選一個資料夾；create 直接取名新建；file 選要匯入的檔案 */
export type Wanted = "folder" | "create" | "file";

type Props = {
  want: Wanted;
  /** 從哪裡開始看 */
  from: string;
  close: () => void;
  folder: (path: string) => void;
  file: (paths: string[]) => void;
  create: (parent: string, name: string) => Promise<void>;
  /** 改用系統的視窗 */
  system: () => void;
};

const LAST = "browse";
const order = new Intl.Collator("zh-Hant", { numeric: true });
const sorted = (all: Entry[]) => [...all].sort((a, b) => order.compare(a.name, b.name));
// 常去的地方很少變，每種語言只問一次
const known: { [K in Language]?: Promise<[string, string][]> } = {};

/** 選位置。系統的視窗第一次打開會讓畫面停住好幾秒，這裡只讀需要的那一層，按下去就有 */
export function Browse({ want, from, close, folder, file, create, system }: Props) {
  const root = useRef<HTMLDialogElement>(null);
  const [here, setHere] = useState<Listing | null>(null);
  const [places, setPlaces] = useState<[string, string][]>([]);
  const [find, setFind] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState<string | null>(want === "create" ? "" : null);
  const seq = useRef(0);

  const go = useCallback(async (path: string) => {
    const n = ++seq.current;
    try {
      const next = await api.browse(path);
      if (n !== seq.current) return;
      setHere(next);
      setError("");
      setFind("");
      localStorage.setItem(LAST, next.path);
      return true;
    } catch (e) {
      if (n === seq.current) setError(String(e));
    }
  }, []);
  useEffect(() => {
    root.current!.showModal();
    // showModal 會把焦點給第一個按鈕
    root.current!.querySelector<HTMLElement>(want === "create" ? "footer input" : "section > input")?.focus();
    const speaking = language();
    void (known[speaking] ??= api.places()).then(setPlaces, () => delete known[speaking]);
    void (async () => {
      const last = localStorage.getItem(LAST);
      if (!(last && (await go(last)))) await go(from);
    })();
  }, []);

  const rows = useMemo(() => {
    const f = find.trim().toLowerCase();
    const all = here ? [...sorted(here.folders).map((e) => ({ ...e, file: false })), ...(want === "file" ? sorted(here.files).map((e) => ({ ...e, file: true })) : [])] : [];
    return f ? all.filter((e) => e.name.toLowerCase().includes(f)) : all;
  }, [here, find, want]);
  const shown = useGrowing(rows.length, 80);
  const make = async () => {
    if (!here || !name?.trim()) return;
    try {
      await create(here.path, name);
    } catch (e) {
      setError(String(e));
    }
  };
  const press = (e: (typeof rows)[number]) => (e.file ? file([e.path]) : e.document && want !== "file" ? folder(e.path) : void go(e.path));

  return (
    <dialog ref={root} className="browse" aria-label={want === "file" ? say.import : say.folder} onClose={close} onPointerDown={(e) => e.target === root.current && close()}>
      <nav>
        {places.map(([n, path]) => (
          <button key={path} data-on={here?.path === path || undefined} onClick={() => void go(path)}>{n}</button>
        ))}
        <span />
        <button onClick={system}>{say.systemDialog}</button>
      </nav>
      <section>
        <div className="trail">
          {here?.trail.slice(-4).map((t) => (
            <button key={t.path} title={t.path} onClick={() => void go(t.path)}>{t.name}</button>
          ))}
        </div>
        <input
          autoFocus={name === null}
          aria-label={say.find}
          placeholder={say.find}
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && rows[0] && find.trim()) press(rows[0]);
            else if (e.key === "Backspace" && !find && here && here.trail.length > 1) void go(here.trail.at(-2)!.path);
          }}
        />
        <ul>
          {rows.slice(0, shown).map((e) => (
            <li key={e.path}>
              <button data-kind={e.file ? "file" : e.document ? "document" : "folder"} title={e.path} onClick={() => press(e)}>{e.name}</button>
            </li>
          ))}
        </ul>
        {error && <p role="status">{error}</p>}
        {want !== "file" && here && (
          <footer>
            {name === null ? (
              <>
                <button className="outlined" onClick={() => setName("")}>{say.newFolder}</button>
                <span />
                <button className="primary" onClick={() => folder(here.path)}>{say.openThis(here.trail.at(-1)!.name)}</button>
              </>
            ) : (
              <>
                <input
                  autoFocus
                  aria-label={say.folderName}
                  placeholder={say.folderName}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void make()}
                />
                <button className="primary" disabled={!name.trim()} onClick={() => void make()}>{say.create}</button>
              </>
            )}
          </footer>
        )}
      </section>
    </dialog>
  );
}
