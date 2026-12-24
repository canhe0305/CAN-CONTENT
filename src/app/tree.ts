import { useCallback, useRef, useState } from "react";
import { api, type Library, type TreeNode } from "../shared/api";
import { say } from "../shared/language";
import type { Reference } from "../versions/Beside";
import type { Showing } from "../versions/Reading";
import type { Fail } from "./desk";
import type { Side } from "./Header";
import type { Importing } from "./intake";

const TREE_OPEN = "tree-open";

export function firstFile(nodes: TreeNode[]): string | null {
  for (const n of nodes) {
    if (n.kind === "note" || n.kind === "bundle") return n.path;
    const hit = firstFile(n.children);
    if (hit) return hit;
  }
  return null;
}

const nameOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.md$/i, "");
const parentOf = (path: string) => path.replace(/[\\/][^\\/]+$/, "");
const asImportPath = (path: string) => (/\.md$/i.test(path) ? path : `${path}/main.md`);

type Needs = {
  currentRoot: () => string | null;
  settle: () => Promise<boolean>;
  openPath: (path: string) => Promise<boolean>;
  closeDoc: () => Promise<void>;
  setFolders: (all: Library[]) => void;
  setBeside: (b: Showing | null) => void;
  setSide: (s: Side) => void;
  setImporting: (i: Importing) => void;
  fail: Fail;
};

/** 左側真實檔案樹的狀態與操作（展開狀態記住，變更後即時重讀，支援多選對照與合併） */
export function useTree({ currentRoot, settle, openPath, closeDoc, setFolders, setBeside, setSide, setImporting, fail }: Needs) {
  const [treeNodes, setTreeNodes] = useState<TreeNode[]>([]);
  const [treeRev, setTreeRev] = useState(0);
  const [treeOpen, setTreeOpen] = useState(() => localStorage.getItem(TREE_OPEN) !== "0");
  const lastFocus = useRef(0);

  const toggleTree = useCallback(() => {
    setTreeOpen((was) => {
      const next = !was;
      localStorage.setItem(TREE_OPEN, next ? "1" : "0");
      return next;
    });
  }, []);

  /** 只用最後一次問到的，慢回來的舊答案不會蓋掉新的 */
  const asked = useRef(0);
  /** 資料夾的名字和裡面的東西一起讀、一起換，兩邊不會對不上 */
  const refreshTree = useCallback(async (): Promise<TreeNode[]> => {
    const mine = ++asked.current;
    try {
      const [folders, nodes] = await Promise.all([api.libraries(), api.tree()]);
      if (mine === asked.current) {
        setFolders(folders);
        setTreeNodes(nodes);
        setTreeRev((n) => n + 1);
      }
      return nodes;
    } catch (e) {
      fail(e);
      return [];
    }
  }, [fail, setFolders]);
  /** 回到這個視窗時看一下有沒有變，不必每次都讀 */
  const glanceTree = useCallback(() => {
    if (Date.now() - lastFocus.current < 1500) return;
    lastFocus.current = Date.now();
    void refreshTree();
  }, [refreshTree]);

  const createSubfolder = useCallback(async (parent?: string) => {
    try {
      await api.createFolder("", parent);
      await refreshTree();
    } catch (e) {
      fail(e);
    }
  }, [fail, refreshTree]);

  const renameInTree = useCallback(async (path: string, name: string) => {
    try {
      const wasOpen = currentRoot() === path;
      if (wasOpen && !(await settle())) return;
      const next = await api.renameEntry(path, name);
      // 先換到新的檔名，接著寫的字才不會存回舊的
      if (wasOpen) await openPath(next);
      await refreshTree();
    } catch (e) {
      fail(e);
    }
  }, [currentRoot, fail, openPath, refreshTree, settle]);

  /** 另一個主題從這一份開始：複製好直接打開 */
  const duplicateInTree = useCallback(async (path: string) => {
    if (!(await settle())) return;
    try {
      const copy = await api.duplicate(path);
      await refreshTree();
      await openPath(copy);
    } catch (e) {
      fail(e);
    }
  }, [fail, openPath, refreshTree, settle]);

  const trashInTree = useCallback(async (path: string) => {
    try {
      const root = currentRoot();
      const wasOpen = !!root && (root === path || root.startsWith(`${path}/`) || root.startsWith(`${path}\\`));
      if (wasOpen && !(await settle())) return;
      await api.trashEntry(path);
      const nodes = await refreshTree();
      if (wasOpen) {
        const fallback = firstFile(nodes);
        if (fallback) await openPath(fallback);
        else await closeDoc();
      }
    } catch (e) {
      fail(e);
    }
  }, [closeDoc, currentRoot, fail, openPath, refreshTree, settle]);

  /** 不複製、不改動原檔，直接把選中的一篇或多篇放進右側 Beside 欄並排對照、逐段抄入 */
  const comparePaths = useCallback(async (paths: string[]) => {
    try {
      const current = currentRoot();
      let list = paths.filter((p) => p !== current);
      if (!list.length) return;
      if (!current) {
        if (!(await openPath(list[0]))) return;
        list = list.slice(1);
        if (!list.length) return;
      }
      const items: Reference[] = await Promise.all(
        list.map(async (p) => ({ id: p, name: nameOf(p), text: await api.readNote(p) })),
      );
      setBeside({ items, at: 0 });
      setSide(null);
    } catch (e) {
      fail(e);
    }
  }, [currentRoot, fail, openPath, setBeside, setSide]);

  /** 把選中的檔案交給既有的 Import 流程併入目前這篇（會自動存 before_import 快照） */
  const mergeIntoCurrent = useCallback(async (paths: string[]) => {
    const current = currentRoot();
    const list = paths.filter((p) => p !== current).map(asImportPath);
    if (!current || !list.length || !(await settle())) return;
    setImporting({ paths: list });
  }, [currentRoot, setImporting, settle]);

  /** 在第一份檔案所在資料夾新建純 .md 單檔，再把選中的多份合併進去（絕不建 main.md 資料夾） */
  const mergeIntoNew = useCallback(async (paths: string[]) => {
    if (!paths.length || !(await settle())) return;
    try {
      const dir = parentOf(paths[0]);
      const created = await api.createNote(say.mergeNewName, dir);
      await refreshTree();
      if (!(await openPath(created))) return;
      setImporting({ paths: paths.map(asImportPath), fresh: true });
    } catch (e) {
      fail(e);
    }
  }, [fail, openPath, refreshTree, setImporting, settle]);

  return { treeNodes, treeRev, treeOpen, toggleTree, refreshTree, glanceTree, createSubfolder, renameInTree, trashInTree, duplicateInTree, comparePaths, mergeIntoCurrent, mergeIntoNew };
}
