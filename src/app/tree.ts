import { useCallback, useRef, useState } from "react";
import { api, type TreeNode } from "../shared/api";
import type { Fail } from "./desk";

const TREE_OPEN = "tree-open";

export function firstFile(nodes: TreeNode[]): string | null {
  for (const n of nodes) {
    if (n.kind === "note" || n.kind === "bundle") return n.path;
    const hit = firstFile(n.children);
    if (hit) return hit;
  }
  return null;
}

type Needs = {
  currentRoot: () => string | null;
  settle: () => Promise<boolean>;
  openPath: (path: string) => Promise<boolean>;
  closeDoc: () => Promise<void>;
  fail: Fail;
};

/** 左側真實檔案樹的狀態與操作（展開狀態記住，變更後即時重讀，節流避免卡頓） */
export function useTree({ currentRoot, settle, openPath, closeDoc, fail }: Needs) {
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

  return { treeNodes, setTreeNodes, treeRev, treeOpen, toggleTree, refreshTree, createSubfolder, renameInTree, trashInTree };
}
