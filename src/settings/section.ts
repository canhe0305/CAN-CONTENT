import type { ReactNode } from "react";

/** 開著的那份文件，讓設置裡的段落用得到 */
export type OpenDocument = {
  asset: (href: string) => string | null;
  settle: () => Promise<boolean>;
  startImport: () => void;
  /** 有投影片但還沒有正文時才提供 */
  draft: (() => void) | null;
  notify: (message: string) => void;
};

export type SectionProps = {
  /** 沒有開著文件時是 null */
  tools: OpenDocument | null;
  /** 關掉設置，游標先回到原處；要去別處的，叫完它再去 */
  close: () => void;
  /** 換一個資料夾放 Daily */
  moveDaily: (to: string) => Promise<void>;
  fail: (e: unknown) => void;
};

/** 左邊的一頁 */
export type Page = {
  id: string;
  /** 寫成函式，換語言才會跟著換 */
  name: () => string;
  parts: Section[];
  /** 沒有開著文件時不出現 */
  needsDocument?: boolean;
};

/** 設置裡的一段：自己讀寫自己的偏好，不認識外框，也不認識別的段落 */
export type Section = (props: SectionProps) => ReactNode;
