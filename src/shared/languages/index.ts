import type { Words } from "../language";

/** 一種別人翻譯的語言。沒翻到的句子會說英文，所以可以一點一點補 */
export type Translation = {
  /** 用它自己的話寫，例如「日本語」 */
  name: string;
  lines: Partial<Words>;
};

/**
 * 繁體中文與英文在 `../language.ts`；其他語言一種一個檔案，在這裡加一行就會出現在設置裡：
 *
 *     import { ja } from "./ja";
 *     export const MORE = { ja };
 *
 * 名字是語言代號（BCP 47，如 ja、fr、zh-Hans）。怎麼翻見同一個資料夾的 README.md
 */
export const MORE: Record<string, Translation> = {};
