import { useCallback, useEffect, useState } from "react";

/** 視窗下方說的那一句話 */
export function useNotice() {
  const [{ text: notice, undo, lasting }, putNotice] = useState<{ text: string; undo?: () => void; lasting?: boolean }>({ text: "" });
  const setNotice = useCallback((text: string, undo?: () => void, lasting?: boolean) => putNotice({ text, undo, lasting }), []);
  const fail = useCallback((e: unknown) => putNotice({ text: String(e), lasting: true }), []);
  // 說完就自己收起來；出錯的留著
  useEffect(() => {
    if (!notice || lasting) return;
    const timer = setTimeout(() => setNotice(""), undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [notice, undo, lasting]);
  return { notice, undo, setNotice, fail };
}
