import type { HistoryItem } from "../shared/api";
import type { Asset } from "../shared/render";
import type { Editor } from "../editor/editor";
import { Beside, type Reference } from "./Beside";
import { Version } from "./History";
import { say } from "../shared/language";

/** 放在旁邊參考的內容；version 有值代表是以前的版本 */
export type Showing = { items: Reference[]; at: number; version?: string; before?: boolean; tab?: "doc" | "slides" };

type Props = {
  beside: Showing;
  item: Reference;
  /** 每一份的名字 */
  labels: string[];
  /** 從「版本」打開的那一版 */
  version?: string;
  closable: boolean;
  revision: number;
  editor: Editor;
  deck: string;
  asset: Asset;
  show: (next: Showing | null) => void;
  shut: () => void;
  rename: (id: string, label: string) => Promise<void>;
  select: (item: HistoryItem) => void;
  restore: (id: string, mainOnly: boolean) => void;
  swap: () => void;
  fail: (e: unknown) => void;
};

/** 正文右邊的參考欄：上面一排是名字與動作，下面是內容（`Beside`） */
export function Reading({ beside, item, labels, version, closable, revision, editor, deck, asset, show, shut, rename, select, restore, swap, fail }: Props) {
  const tab = beside.tab ?? "doc";
  return (
    <aside className="beside" data-view={tab} aria-label={say.reference}>
      <div className="page-name">
        {version && (
          <Version id={version} revision={revision} rename={rename} select={select} back={() => show(null)} done={() => editor.focus()} fail={fail} />
        )}
        {!version && beside.items.map((x, i) => (
          <button key={x.id} aria-pressed={x === item} title={beside.version ? undefined : x.name} onClick={() => show({ ...beside, at: i })}>
            {labels[i]}
          </button>
        ))}
        {item.slides !== undefined &&
          (["doc", "slides"] as const).map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => show({ ...beside, tab: t })}>
              {t === "doc" ? say.text : say.slides}
            </button>
          ))}
        <span />
        {beside.version && (
          <button onClick={() => restore(beside.version!, tab === "doc")}>{tab === "doc" ? say.restore : say.restoreAll}</button>
        )}
        {!beside.version && (
          <button aria-label={say.swap} title={say.swap} onClick={swap}>
            ⇄
          </button>
        )}
        {closable && (
          <button aria-label={say.close} onClick={shut}>
            ✕
          </button>
        )}
      </div>
      <Beside
        key={`${item.id}:${tab}`}
        item={item}
        view={tab}
        editor={editor}
        deck={deck}
        before={beside.before}
        lead={!!beside.version}
        asset={asset}
        fail={fail}
      />
    </aside>
  );
}
