import { useCallback, useReducer, useRef } from "react";
import { assetUrl } from "../shared/api";

/** 圖片的網址：檔案換了就換網址，畫面才會重新載入 */
export function useAssets() {
  /** 每張圖各有版本：多一張圖時，其他的不重新載入 */
  const versions = useRef({ base: 0, names: new Map<string, number>() });
  const [assetRevision, seeAssets] = useReducer((n: number) => n + 1, 0);
  const bumpAssets = useCallback((names?: string[]) => {
    const now = Date.now();
    if (!names) versions.current = { base: now, names: new Map() };
    else {
      // 名字取自內容的圖不會變，除非之前缺了現在才有
      const broken = [...document.images].filter((i) => i.complete && !i.naturalWidth).map((i) => decodeURIComponent(i.src));
      const stale = names.filter((n) => !/^img-[\da-f]{8,}\.\w+$/.test(n) || broken.some((src) => src.includes(n)));
      if (!stale.length) return;
      for (const n of stale) versions.current.names.set(n, now);
    }
    seeAssets();
  }, []);
  const asset = useCallback((href: string) => assetUrl(href, (n) => versions.current.names.get(n) ?? (/^img-[\da-f]{8,}\.\w+$/.test(n) ? 0 : versions.current.base)), [assetRevision]);
  return { asset, assetRevision, bumpAssets };
}
