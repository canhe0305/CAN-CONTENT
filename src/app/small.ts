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
  /** 小紙是從圓打開的：看完去做別的事，它就回到圓 */
  const fromBall = useRef(false);
  const wasSmall = useRef(false);
  useEffect(() => {
    if (small === wasSmall.current) return;
    wasSmall.current = small;
    void api.float(small).catch(fail);
    if (!small) fromBall.current = false;
    if (!small && !open()) void back();
  }, [small, fail, back]);
  const grow = () => ((fromBall.current = false), api.grow().catch(fail));
  const rounding = useRef(false);
  const round = async (quiet = false) => {
    if (rounding.current) return;
    rounding.current = true;
    try {
      if (!open() || (await settle())) {
        fromBall.current = true;
        await api.ball(true, docked());
      } else if (!quiet && innerWidth < SMALL) await grow();
    } catch (e) {
      fail(e);
    } finally {
      rounding.current = false;
    }
  };
  const roundRef = useRef(round);
  roundRef.current = round;
  useEffect(() => {
    if (!small) return;
    const leave = () => fromBall.current && void roundRef.current(true);
    addEventListener("blur", leave);
    return () => removeEventListener("blur", leave);
  }, [small]);
  return { small, size, round, grow };
}
