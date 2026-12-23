/** 放不回去的一處：在正文第幾行、那一段的字，和原因（和標題一樣時是空的） */
export type Place = { line: number; text: string; why: string };
/** 做不到的先給人看；rest 是「其餘照做」那個按鈕的字，沒有其餘的就是 null */
export type Stuck = { title: string; places: Place[]; rest: string | null };

/** 匯出選單多出來的一項，由插件給；選單不必認識是哪一個插件 */
export type Extra = {
  /** 選單上的字 */
  title: string;
  /** 有好幾項同名時，用它挑 */
  item: string;
  /** 存檔視窗：建議的檔名，和格式的名字 */
  name: string;
  kind: string;
  ext: string;
  /** 選了才問做不做得到，可以慢；null 是全部可以 */
  check: (text: string) => Promise<Stuck | null>;
  /** rest：看過做不到的，其餘照做。回傳做完要補的一句 */
  write: (text: string, dest: string, rest: boolean) => Promise<string>;
};
