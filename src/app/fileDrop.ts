import { useEffect, useRef, useState } from "react";

type Options = {
  takeFiles: (files: File[]) => Promise<void>;
  /** 正在匯入或放映，先不收 */
  busy: boolean;
  /** mini 自己接 */
  small: boolean;
};

/** 檔案可以扔在視窗任何地方。回傳現在是不是正拖著檔案 */
export function useFileDrop(options: Options) {
  const [dropping, setDropping] = useState(false);
  const dropRef = useRef(options);
  dropRef.current = options;
  useEffect(() => {
    // mini 自己接
    const has = (e: DragEvent) => !dropRef.current.small && !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      setDropping(!dropRef.current.busy && !(e.target as Element).closest?.(".deck, .days"));
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setDropping(false);
    // 有文件時由這裡整批接手；只有圖片時先讓正文與投影片決定放在哪裡
    const first = (e: DragEvent) => {
      setDropping(false);
      // Daily 那一欄自己收
      if (!has(e) || (e.target as Element).closest?.(".days")) return;
      const files = [...e.dataTransfer!.files];
      if (!dropRef.current.busy && files.length && files.every((f) => f.type.startsWith("image/"))) return;
      e.preventDefault();
      e.stopPropagation();
      if (!dropRef.current.busy) void dropRef.current.takeFiles(files);
    };
    const rest = (e: DragEvent) => {
      if (!has(e) || e.defaultPrevented) return;
      e.preventDefault();
      void dropRef.current.takeFiles([...e.dataTransfer!.files]);
    };
    addEventListener("dragover", over);
    addEventListener("dragleave", leave);
    addEventListener("drop", first, true);
    addEventListener("drop", rest);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("dragleave", leave);
      removeEventListener("drop", first, true);
      removeEventListener("drop", rest);
    };
  }, []);
  return dropping;
}
