import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api, type Library, type TreeNode } from "../shared/api";
import { language, say, useLanguage } from "../shared/language";
import { Popup, type Point } from "../shared/Popup";
import { Folders } from "./Folders";

type Props = {
  folders: Library[];
  nodes: TreeNode[];
  active: string | null;
  revision: number;
  open: (path: string) => void;
  /** Daily 的位置；它固定在最上面，不管開著哪個資料夾 */
  daily: string;
  openDaily: () => Promise<void>;
  /** 打開某份文件底下的一版 */
  openKept: (doc: string, path: string) => Promise<void>;
  goBack: (doc: string) => Promise<void>;
  keepVersion: () => Promise<void>;
  duplicate: (path: string) => Promise<void>;
  refresh: () => Promise<unknown>;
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

/** 左邊只列最近幾版，更早的在「回到之前」 */
const RECENT = 5;
const KINDS: Record<string, string> = { docx: "Word", pptx: "PowerPoint", pdf: "PDF" };
const day = { zh: new Intl.DateTimeFormat("zh-Hant", { month: "numeric", day: "numeric" }), en: new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }) };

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
  daily,
  openDaily,
  openKept,
  goBack,
  keepVersion,
  duplicate,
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
  /** 開著的文件，底下的版本預設攤開；收起來的記在這裡 */
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ at: Point; node: TreeNode } | null>(null);
  const [editing, setEditing] = useState<{ path: string; value: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;

  /** Daily 已經在最上面，不再列一次；和別的筆記放在同一個資料夾時，那個資料夾照列 */
  const listed = useMemo(() => nodes.filter((n) => n.path !== daily || n.kind === "folder"), [nodes, daily]);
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
    walk(listed);
    return out;
  }, [listed, expanded, children]);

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

  const isDoc = (n: TreeNode) => n.kind === "note" || n.kind === "bundle";
  const isOpened = (n: TreeNode) => (isDoc(n) && n.path === active ? !shut.has(n.path) : expanded.has(n.path));
  const fold = (n: TreeNode) => {
    if (n.path !== active) return toggleDir(n.path);
    const next = new Set(shut);
    if (!next.delete(n.path)) next.add(n.path);
    setShut(next);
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
    if (isDoc(node) && !selected.has(node.path)) {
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

  const multiPaths = menu && isDoc(menu.node) && selected.size > 1 && selected.has(menu.node.path)
    ? visibleFiles.filter((p) => selected.has(p))
    : [];

  /** 文件底下的一版或匯入時的原版 */
  const renderKept = (node: TreeNode, doc: TreeNode, depth: number, name = node.name) => (
    <li key={node.path}>
      <button
        className="tree-row tree-kept"
        style={{ paddingLeft: `${12 + depth * 14}px` }}
        title={node.path}
        onClick={() => (node.kind === "original" ? void api.openOriginal(node.path).catch(fail) : void openKept(doc.path, node.path))}
        onContextMenu={(e) => onContext(e, node)}
      >
        <span className="tree-mark" />
        <span className="tree-name">{name}</span>
        {node.kind === "version" && node.time && <time>{day[language() === "zh" ? "zh" : "en"].format(node.time)}</time>}
      </button>
    </li>
  );

  const renderNode = (node: TreeNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const isOpen = (isFolder || node.children.length > 0) && isOpened(node);
    const isCurrent = node.path === active;
    const isPicked = !isFolder && !isCurrent && selected.has(node.path);
    const isEditing = editing?.path === node.path;
    const list = isFolder ? (children[node.path] ?? node.children) : [];
    const made = isFolder ? [] : node.children.filter((c) => c.kind === "version");
    const originals = isFolder ? [] : node.children.filter((c) => c.kind === "original");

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
            <span
              className="tree-mark"
              data-open={isOpen || undefined}
              aria-hidden="true"
              onClick={(e) => !isFolder && node.children.length && (e.stopPropagation(), fold(node))}
            >
              {isFolder || node.children.length ? "›" : ""}
            </span>
            <span className="tree-name">{node.name}</span>
          </button>
        )}
        {isFolder && isOpen && list.length > 0 && (
          <ul>{list.map((child) => renderNode(child, depth + 1))}</ul>
        )}
        {!isFolder && isOpen && (
          <ul>
            {made.slice(0, RECENT).map((v) => renderKept(v, node, depth + 1))}
            {made.length > RECENT && (
              <li>
                <button className="tree-row tree-kept" style={{ paddingLeft: `${12 + (depth + 1) * 14}px` }} onClick={() => void goBack(node.path)}>
                  <span className="tree-mark" />
                  <span className="tree-name">{say.earlier(made.length - RECENT)}</span>
                </button>
              </li>
            )}
            {originals.map((o) => renderKept(o, node, depth + 1, originals.length > 1 ? o.name : say.originalFile(KINDS[o.name.split(".").pop()!.toLowerCase()] ?? "")))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <aside className="tree" aria-label={say.treeLabel}>
      {daily && (
        <button
          className="tree-row tree-daily"
          data-active={active === daily || undefined}
          title={daily}
          onClick={() => void openDaily()}
          onContextMenu={(e) => onContext(e, { name: "Daily", path: daily, kind: "bundle", children: [] })}
        >
          Daily
        </button>
      )}
      <div className="tree-head">
        <Folders folders={folders} changed={refresh} openFolder={openFolder} create={createFolder} fail={fail} />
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
        {listed.length ? (
          <ul>{listed.map((n) => renderNode(n, 0))}</ul>
        ) : (
          // 還沒讀到之前不說是空的
          revision > 0 && <p className="tree-empty">{say.emptyFolder}</p>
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
              {isDoc(menu.node) && menu.node.path !== active && menu.node.path !== daily && (
                <>
                  <button role="menuitem" onClick={() => (closeMenu(), void compare([menu.node.path]))}>{say.compareWithCurrent}</button>
                  {active && <button role="menuitem" onClick={() => (closeMenu(), void mergeInto([menu.node.path]))}>{say.mergeIntoCurrent}</button>}
                </>
              )}
              {isDoc(menu.node) && <button role="menuitem" onClick={() => (closeMenu(), void goBack(menu.node.path))}>{say.goBack}</button>}
              {isDoc(menu.node) && menu.node.path !== daily && (
                <>
                  {menu.node.path === active && <button role="menuitem" onClick={() => (closeMenu(), void keepVersion())}>{say.keepVersion}</button>}
                  <button role="menuitem" onClick={() => (closeMenu(), void duplicate(menu.node.path))}>{say.duplicate}</button>
                </>
              )}
              {(isDoc(menu.node) || menu.node.kind === "folder") && menu.node.path !== daily && <button role="menuitem" onClick={() => startRename(menu.node)}>{say.renameEntry}</button>}
              <button role="menuitem" onClick={() => (closeMenu(), void api.reveal(menu.node.path).catch(fail))}>{say.showInFinder}</button>
              {menu.node.path !== daily && <button role="menuitem" onClick={() => (closeMenu(), void trash(menu.node.path))}>{say.moveToTrash}</button>}
            </>
          )}
        </Popup>
      )}
    </aside>
  );
});
