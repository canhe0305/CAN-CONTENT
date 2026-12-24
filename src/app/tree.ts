import { useCallback, useRef, useState } from "react";
import { api, type TreeNode } from "../shared/api";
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
  setBeside: (b: Showing | null) => void;
  setSide: (s: Side) => void;
  setImporting: (i: Importing) => void;
  fail: Fail;
};

/** 左側真實檔案樹的狀態與操作（展開狀態記住，變更後即時重讀，支援多選對照與合併） */
export function useTree({ currentRoot, settle, openPath, closeDoc, setBeside, setSide, setImporting, fail }: Needs) {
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

  const refreshTree = useCallback(async (fromFocus = false) => {
    if (fromFocus) {
      const now = Date.now();
      if (now - lastFocus.current < 1500) return;
      lastFocus.current = now;
    }
    try {
      const nodes = await api.tree();
      setTreeNodes(nodes);
      setTreeRev((n) => n + 1);
    } catch (e) {
      fail(e);
    }
  }, [fail]);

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
      await refreshTree();
      if (wasOpen) await openPath(next);
    } catch (e) {
      fail(e);
    }
  }, [currentRoot, fail, openPath, refreshTree, settle]);

  const trashInTree = useCallback(async (path: string) => {
    try {
      const root = currentRoot();
      const wasOpen = !!root && (root === path || root.startsWith(`${path}/`) || root.startsWith(`${path}\\`));
      if (wasOpen && !(await settle())) return;
      await api.trashEntry(path);
      const nodes = await api.tree();
      setTreeNodes(nodes);
      setTreeRev((n) => n + 1);
      if (wasOpen) {
        const fallback = firstFile(nodes);
        if (fallback) await openPath(fallback);
        else await closeDoc();
      }
    } catch (e) {
      fail(e);
    }
  }, [closeDoc, currentRoot, fail, openPath, settle]);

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

  return { treeNodes, setTreeNodes, treeRev, treeOpen, toggleTree, refreshTree, createSubfolder, renameInTree, trashInTree, comparePaths, mergeIntoCurrent, mergeIntoNew };
}
