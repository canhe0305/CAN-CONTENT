import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { docked } from "../shared/dock";
import { api } from "../shared/api";

/** 比這更窄就是 mini */
const SMALL = 640;

type Options = {
  settle: () => Promise<boolean>;
  fail: (e: unknown) => void;
  /** 有沒有開著的文件 */
  open: () => boolean;
  /** 放大回到首頁時重新讀清單 */
  back: () => unknown;
};

/** 視窗縮成小紙、收成圓，再放大回來 */
export function useSmall({ settle, fail, open, back }: Options) {
  /** 視窗縮到很小就是 mini：浮在最上層，只收東西。原本的畫面維持原來的大小，放大時一切還在原位 */
  const [small, setSmall] = useState(innerWidth < SMALL);
  const size = useRef({ width: 1200, height: 800 });
  useLayoutEffect(() => {
    const fit = () => {
      if (innerWidth >= SMALL) size.current = { width: innerWidth, height: innerHeight };
      setSmall(innerWidth < SMALL);
    };
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, []);
  const wasSmall = useRef(false);
  useEffect(() => {
    if (small === wasSmall.current) return;
    wasSmall.current = small;
    void api.float(small).catch(fail);
    if (!small && !open()) void back();
  }, [small, fail, back]);
  const grow = () => api.grow().catch(fail);
  const rounding = useRef(false);
  const round = async () => {
    if (rounding.current) return;
    rounding.current = true;
    try {
      if (!open() || (await settle())) await api.ball(docked());
      else if (innerWidth < SMALL) await grow();
    } catch (e) {
      fail(e);
    } finally {
      rounding.current = false;
    }
  };
  return { small, size, round, grow };
}
