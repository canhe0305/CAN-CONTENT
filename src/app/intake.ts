import { useCallback, useState } from "react";
import { afterImport, filed } from "../plugins";
import { api, isDocument, type Noise, type Snapshot } from "../shared/api";
import { pick } from "../shared/ask";
import { say } from "../shared/language";
import { together } from "../transfer/Devour";
import type { Reference } from "../versions/Beside";
import type { Showing } from "../versions/Reading";
import type { Desk, Fail, Notify } from "./desk";
import type { Side } from "./Header";

export type Importing = { paths: string[]; fresh?: boolean; auto?: boolean } | null;

type Needs = Desk & {
  importing: Importing;
  setImporting: (i: Importing) => void;
  /** folder：自己一個資料夾，原版和各個版本都放在裡面 */
  create: (name: string, dir?: string, folder?: boolean) => Promise<boolean>;
  refreshTree: () => Promise<unknown>;
  goHome: () => Promise<void>;
  settle: () => Promise<boolean>;
  restore: (id: string) => Promise<void>;
  reveal: (line: number) => void;
  /** 整理過段落，投影片要重新對上 */
  tidied: (did: boolean) => void;
  setBeside: (b: Showing | null) => void;
  setSide: (side: Side) => void;
  setCurrent: (id: string | null) => void;
  bumpAssets: () => void;
  bump: () => void;
  setNotice: Notify;
  fail: Fail;
};

/** 放進來的東西：檔案成為文件或併進來，圖片存進 _assets */
export function useIntake(needs: Needs) {
  const { editor, store, project, importing, setImporting, create, refreshTree, goHome, settle, restore, reveal, tidied } = needs;
  const { setBeside, setSide, setCurrent, bumpAssets, bump, setNotice, fail } = needs;
  /** 剛匯入的檔案裡被丟掉的格式 */
  const [eaten, setEaten] = useState<Noise | null>(null);

  /** 匯入成一份新的文件，不併進任何現有的 */
  const importAs = useCallback(
    async (paths: string[]) => {
      const name = paths[0].split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");
      if (await create(name, undefined, true)) setImporting({ paths, fresh: true, auto: true });
    },
    [create],
  );
  const cancelImport = async () => {
    if (importing?.fresh) await goHome();
    else setImporting(null);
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
    const paths = await pick({
      multiple: true,
      title: say.chooseImages,
      filters: [{ name: say.images, extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] }],
    });
    return keepImages(paths ?? [], api.importFile);
  };
  const saveImages = (files: File[]) => keepImages(files, async (f) => api.importBytes(new Uint8Array(await f.arrayBuffer())));
  const insertPicture = async () => editor.current!.addPictures(await pickImages());
  const startImport = async () => {
    if (!(await settle())) return;
    try {
      setImporting({ paths: await api.importScan() });
    } catch (e) {
      fail(e);
    }
  };
  /** 扔進視窗的檔案一律成為新的一份，不動正在寫的；要併進來用「匯入文件」。圖片在這裡只處理沒有落在正文或投影片上的 */
  const takeFiles = async (files: File[]) => {
    const [docs, images] = [files.filter((f) => isDocument(f.name)), files.filter((f) => f.type.startsWith("image/"))];
    const other = files.find((f) => !docs.includes(f) && !images.includes(f));
    if (other) setNotice(/\.(doc|ppt)$/i.test(other.name) ? say.oldFormat(other.name) : say.unreadable(other.name));
    if (!docs.length && !images.length) return;
    try {
      const fresh = !!docs.length || !project.current;
      const paths: string[] = [];
      for (const [i, f] of docs.entries()) paths.push(await api.stash(f, i));
      if (fresh && !(await create(docs[0]?.name.replace(/\.[^.]+$/, "") ?? "", undefined, !!docs.length))) return;
      if (images.length) editor.current!.addPictures(await saveImages(images));
      if (paths.length && (await settle())) setImporting({ paths, fresh: fresh && !images.length, auto: true });
    } catch (e) {
      fail(e);
    }
  };
  const imported = async (snap: Snapshot, wrote: boolean, items: Reference[], text: string, warnings: string[], noises: Noise[], files: string[]) => {
    const p = project.current!;
    const fresh = importing?.fresh;
    const was = editor.current!.text().split("\n");
    const pages = store.current!.slides.length;
    p.main.adopt(snap.main.text ?? "", snap.main.sha);
    p.slides.adopt(snap.slides.text ?? "", snap.slides.sha);
    // 匯入視窗一收，剛讀的檔案就放掉了，插件要留的先留
    const lost = files.length ? await filed({ root: p.root, files }) : [];
    if (project.current !== p) return;
    setImporting(null);
    setEaten(together(noises));
    setBeside(items.length ? { items, at: 0 } : null);
    if (items.length) setSide(null);
    else if (store.current!.slides.length > pages) setSide("slides");
    setCurrent(store.current!.slides[pages]?.id ?? null);
    bumpAssets();
    bump();
    void refreshTree();
    if (!wrote) return;
    // 帶到剛匯入的地方，不必自己去找
    const now = text.split("\n");
    const at = now.findIndex((l, i) => l !== was[i] && l.trim());
    if (at >= 0) reveal(fresh ? 1 : at + 1);
    void afterImport({ editor: editor.current!, old: fresh ? "" : was.join("\n"), notify: setNotice }, () => project.current === p, fail).then(tidied);
    if (fresh) return setNotice([...warnings, ...lost].join("　"));
    const before = (await api.history())[1]?.id;
    setNotice([say.imported, ...lost].join("　"), before ? () => void restore(before) : undefined);
  };

  return { eaten, setEaten, importAs, cancelImport, pickImages, saveImages, insertPicture, startImport, takeFiles, imported };
}
