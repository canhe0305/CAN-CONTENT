import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { api, type Library, type TreeNode } from "../shared/api";
import { say, useLanguage } from "../shared/language";
import { Popup, type Point } from "../shared/Popup";
import { Folders } from "./Folders";

type Props = {
  folders: Library[];
  nodes: TreeNode[];
  active: string | null;
  open: (path: string) => void;
  changed: () => Promise<void>;
  refresh: () => Promise<void>;
  newNote: (dir?: string) => void;
  newFolder: (parent?: string) => Promise<void>;
  rename: (path: string, name: string) => Promise<void>;
  trash: (path: string) => Promise<void>;
  pickFolder: () => void;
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
 * 左側可折疊的真實檔案樹：直接反映資料夾裡的層級與 .md 檔名，
 * 不用邊框或分割線，只退在中間調背景裡，把亮度留給正在寫的那張紙。
 */
export function Tree({ folders, nodes, active, open, changed, refresh, newNote, newFolder, rename, trash, pickFolder, fail }: Props) {
  useLanguage();
  const [expanded, setExpanded] = useState<Set<string>>(loadExpanded);
  const [menu, setMenu] = useState<{ at: Point; node: TreeNode } | null>(null);
  const [editing, setEditing] = useState<{ path: string; value: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  // 正在寫的檔案落在子資料夾裡時，自動展開它的每一層上層
  useEffect(() => {
    if (!active) return;
    const find = (list: TreeNode[], parents: string[]): string[] | null => {
      for (const n of list) {
        if (n.path === active) return parents;
        if (n.kind === "folder") {
          const hit = find(n.children, [...parents, n.path]);
          if (hit) return hit;
        }
      }
      return null;
    };
    const need = find(nodes, []);
    if (!need || !need.some((p) => !expanded.has(p))) return;
    const next = new Set(expanded);
    need.forEach((p) => next.add(p));
    setExpanded(next);
    saveExpanded(next);
  }, [active, nodes]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing?.path]);

  const toggleDir = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setExpanded(next);
    saveExpanded(next);
  };

  const onContext = (e: MouseEvent, node: TreeNode) => {
    e.preventDefault();
    e.stopPropagation();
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

  const renderNode = (node: TreeNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const isOpen = isFolder && expanded.has(node.path);
    const isCurrent = node.path === active;
    const isEditing = editing?.path === node.path;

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
            title={node.path}
            onClick={() => (isFolder ? toggleDir(node.path) : open(node.path))}
            onContextMenu={(e) => onContext(e, node)}
          >
            <span className="tree-mark" data-open={isOpen || undefined} aria-hidden="true">
              {isFolder ? "›" : ""}
            </span>
            <span className="tree-name">{node.name}</span>
          </button>
        )}
        {isFolder && isOpen && node.children.length > 0 && (
          <ul>{node.children.map((child) => renderNode(child, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return (
    <aside className="tree" aria-label={say.treeLabel}>
      <div className="tree-head">
        <Folders folders={folders} changed={changed} create={pickFolder} fail={fail} />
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
          {menu.node.kind === "folder" && (
            <>
              <button role="menuitem" onClick={() => (closeMenu(), newNote(menu.node.path))}>{say.newNote}</button>
              <button role="menuitem" onClick={() => (closeMenu(), void newFolder(menu.node.path))}>{say.newSubfolder}</button>
            </>
          )}
          <button role="menuitem" onClick={() => startRename(menu.node)}>{say.renameEntry}</button>
          <button role="menuitem" onClick={() => (closeMenu(), void api.reveal(menu.node.path).catch(fail))}>{say.showInFinder}</button>
          <button role="menuitem" onClick={() => (closeMenu(), void trash(menu.node.path))}>{say.moveToTrash}</button>
        </Popup>
      )}
    </aside>
  );
}
