import { useEffect, useMemo } from "react";
import type { Block } from "../shared/api";
import { renderMarkdown, type Asset } from "../shared/render";
import { say } from "../shared/language";

type Props = { blocks: Block[]; asset: Asset; follow: (href: string) => void; close: () => void };

/** 投影片上的連結指到正文時，在旁邊看那一段原文 */
export function Peek({ blocks, asset, follow, close }: Props) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [close]);
  const html = useMemo(() => ({ __html: renderMarkdown(blocks.map((b) => b.source).join("\n\n"), asset) }), [blocks, asset]);
  return (
    <aside className="peek" aria-label={say.sourceText}>
      <button className="outlined" autoFocus onClick={close}>
        {say.close}
      </button>
      <div
        className="prose"
        dangerouslySetInnerHTML={html}
        onClick={(e) => {
          const a = (e.target as Element).closest("a");
          if (!a) return;
          e.preventDefault();
          follow(a.getAttribute("href")!);
        }}
      />
    </aside>
  
  );
}
