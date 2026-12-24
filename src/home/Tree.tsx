import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api, type Library, type TreeNode } from "../shared/api";
import { say, useLanguage } from "../shared/language";
import { Popup, type Point } from "../shared/Popup";
import { Folders } from "./Folders";

type Props = {
  folders: Library[];
  nodes: TreeNode[];
  active: string | null;
  revision: number;
  open: (path: string) => void;
  changed: () => Promise<void>;
  refresh: () => Promise<void>;
  newNote: (dir?: string) => void;
  newFolder: (parent?: string) => Promise<void>;
  rename: (path: string, name: string) => Promise<void>;
  trash: (path: string) => Promise<void>;
  compare: (paths: string[]) => Promise<void>;
  mergeInto: (paths: string[]) => Promise<void>;
  mergeNew: (paths: string[]) => Promise<void>;
  openFolder: () => void;
  createFolder: () => void;
  fail: (e: unknown) => void;
};

const OPEN_KEY = "tree-expanded";
function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}
function saveExpanded(set: Set<string>) {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...set]));
  } catch {
    /* ignore */
  }
}

/**
 * 左側可折疊的真實檔案樹：按需載入每個展開的資料夾（大型 Obsidian 庫也保持流暢），
 * 支援 ⌘/Ctrl 與 Shift 多選，右鍵可直接並排對照或合併多篇筆記。
 */
export const Tree = memo(function Tree({
  folders,
  nodes,
  active,
  revision,
  open,
  changed,
  refresh,
  newNote,
  newFolder,
  rename,
  trash,
  compare,
  mergeInto,
  mergeNew,
  openFolder,
  createFolder,
  fail,
}: Props) {
  useLanguage();
  const [expanded, setExpanded] = useState<Set<string>>(loadExpanded);
  const [children, setChildren] = useState<Record<string, TreeNode[]>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ at: Point; node: TreeNode } | null>(null);
  const [editing, setEditing] = useState<{ path: string; value: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;

  const visibleFiles = useMemo(() => {
    const out: string[] = [];
    const walk = (list: TreeNode[]) => {
      for (const n of list) {
        if (n.kind === "folder") {
          if (expanded.has(n.path)) walk(children[n.path] ?? n.children);
        } else {
          out.push(n.path);
        }
      }
    };
    walk(nodes);
    return out;
  }, [nodes, expanded, children]);

  const loadDir = useCallback(async (path: string) => {
    try {
      const list = await api.listDir(path);
      setChildren((prev) => ({ ...prev, [path]: list }));
    } catch {
      // 資料夾可能已被刪除或移走
    }
  }, []);

  // 換庫或手動／聚焦刷新時，只重讀目前展開且存在的資料夾
  useEffect(() => {
    const openNow = [...expandedRef.current];
    if (!openNow.length || typeof api.listDir !== "function") return;
    let cancelled = false;
    void (async () => {
      const next: Record<string, TreeNode[]> = {};
      await Promise.all(
        openNow.map(async (dir) => {
          try {
            next[dir] = await api.listDir(dir);
          } catch {
            /* skip missing */
          }
        }),
      );
      if (!cancelled) setChildren(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [revision]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing?.path]);

  const toggleDir = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) {
      next.delete(path);
    } else {
      next.add(path);
      if (typeof api.listDir === "function" && !children[path]) void loadDir(path);
    }
    setExpanded(next);
    saveExpanded(next);
  };

  const clickFile = (e: MouseEvent, node: TreeNode) => {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      const next = new Set(selected);
      if (next.has(node.path)) next.delete(node.path);
      else next.add(node.path);
      setSelected(next);
      anchor.current = node.path;
      return;
    }
    if (e.shiftKey && anchor.current) {
      const [a, b] = [visibleFiles.indexOf(anchor.current), visibleFiles.indexOf(node.path)];
      if (a >= 0 && b >= 0) {
        e.preventDefault();
        const [from, to] = a < b ? [a, b] : [b, a];
        setSelected(new Set(visibleFiles.slice(from, to + 1)));
        return;
      }
    }
    setSelected(new Set([node.path]));
    anchor.current = node.path;
    open(node.path);
  };

  const onContext = (e: MouseEvent, node: TreeNode) => {
    e.preventDefault();
    e.stopPropagation();
    if (node.kind !== "folder" && !selected.has(node.path)) {
      setSelected(new Set([node.path]));
      anchor.current = node.path;
    }
    setMenu({ at: { x: e.clientX, y: e.clientY }, node });
  };

  const startRename = (node: TreeNode) => {
    closeMenu();
    const base = node.kind === "note" ? node.name.replace(/\.md$/i, "") : node.name;
    setEditing({ path: node.path, value: base });
  };

  const commitRename = async () => {
    if (!editing) return;
    const { path, value } = editing;
    setEditing(null);
    if (!value.trim()) return;
    await rename(path, value.trim());
  };

  const multiPaths = menu && menu.node.kind !== "folder" && selected.size > 1 && selected.has(menu.node.path)
    ? visibleFiles.filter((p) => selected.has(p))
    : [];

  const renderNode = (node: TreeNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const isOpen = isFolder && expanded.has(node.path);
    const isCurrent = node.path === active;
    const isPicked = !isFolder && !isCurrent && selected.has(node.path);
    const isEditing = editing?.path === node.path;
    const list = isFolder ? (children[node.path] ?? node.children) : [];

    return (
      <li key={node.path}>
        {isEditing ? (
          <input
            ref={inputRef}
            className="tree-edit"
            style={{ paddingLeft: `${12 + depth * 14}px` }}
            value={editing.value}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onBlur={() => void commitRename()}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void commitRename();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditing(null);
              }
            }}
          />
        ) : (
          <button
            className={`tree-row tree-${node.kind}`}
            style={{ paddingLeft: `${12 + depth * 14}px` }}
            data-active={isCurrent || undefined}
            data-selected={isPicked || undefined}
            title={node.path}
            onClick={(e) => (isFolder ? toggleDir(node.path) : clickFile(e, node))}
            onContextMenu={(e) => onContext(e, node)}
          >
            <span className="tree-mark" data-open={isOpen || undefined} aria-hidden="true">
              {isFolder ? "›" : ""}
            </span>
            <span className="tree-name">{node.name}</span>
          </button>
        )}
        {isFolder && isOpen && list.length > 0 && (
          <ul>{list.map((child) => renderNode(child, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return (
    <aside className="tree" aria-label={say.treeLabel}>
      <div className="tree-head">
        <Folders folders={folders} changed={changed} openFolder={openFolder} create={createFolder} fail={fail} />
        <div className="tree-acts">
          <button title={say.newNote} aria-label={say.newNote} onClick={() => newNote()}>＋</button>
          <button title={say.newSubfolder} aria-label={say.newSubfolder} onClick={() => void newFolder()}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 4.5h4.2l1.3 1.5H14v7H2z" />
              <path d="M8 8v3M6.5 9.5h3" />
            </svg>
          </button>
        </div>
      </div>
      <div className="tree-scroll" onDoubleClick={(e) => e.target === e.currentTarget && void refresh()}>
        {nodes.length ? (
          <ul>{nodes.map((n) => renderNode(n, 0))}</ul>
        ) : (
          <p className="tree-empty">{say.emptyFolder}</p>
        )}
      </div>
      {menu && (
        <Popup narrow at={menu.at} label={menu.node.name} close={closeMenu}>
          {multiPaths.length > 1 ? (
            <>
              <button role="menuitem" onClick={() => (closeMenu(), void compare(multiPaths))}>{say.compareSelected(multiPaths.length)}</button>
              {active && <button role="menuitem" onClick={() => (closeMenu(), void mergeInto(multiPaths))}>{say.mergeIntoCurrent}</button>}
              <button role="menuitem" onClick={() => (closeMenu(), void mergeNew(multiPaths))}>{say.mergeIntoNew}</button>
            </>
          ) : (
            <>
              {menu.node.kind === "folder" && (
                <>
                  <button role="menuitem" onClick={() => (closeMenu(), newNote(menu.node.path))}>{say.newNote}</button>
                  <button role="menuitem" onClick={() => (closeMenu(), void newFolder(menu.node.path))}>{say.newSubfolder}</button>
                </>
              )}
              {menu.node.kind !== "folder" && menu.node.path !== active && (
                <>
                  <button role="menuitem" onClick={() => (closeMenu(), void compare([menu.node.path]))}>{say.compareWithCurrent}</button>
                  {active && <button role="menuitem" onClick={() => (closeMenu(), void mergeInto([menu.node.path]))}>{say.mergeIntoCurrent}</button>}
                </>
              )}
              <button role="menuitem" onClick={() => startRename(menu.node)}>{say.renameEntry}</button>
              <button role="menuitem" onClick={() => (closeMenu(), void api.reveal(menu.node.path).catch(fail))}>{say.showInFinder}</button>
              <button role="menuitem" onClick={() => (closeMenu(), void trash(menu.node.path))}>{say.moveToTrash}</button>
            </>
          )}
        </Popup>
      )}
    </aside>
  );
});
