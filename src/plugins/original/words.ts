import { many, words } from "../../shared/language";

export const say = words({
  name: ["Word 原檔", "Word original"],
  about: ["匯入 Word 時留著原檔，寫完可以從匯出存回去：只換你改過的字，版面不動。", "Keeps the original when you import a Word file. Export can then put your edits back, changing only the words and not the layout."],
  note: ["不連網。只支援 .docx；新加、刪掉或搬動的段落，和清單、表格裡的改動，放不回去。", "Stays offline. Works with .docx only. Added, removed or moved paragraphs and changes in lists or tables can’t go back."],
  back: ["存回原來的 Word", "Save back to original Word"],
  notKept: [(name: string, why: string) => `沒有留下 ${name} 的原檔：${why}`, (name: string, why: string) => `Couldn’t keep the original of ${name}: ${why}`],
  stuck: [(n: number) => `${n} 處放不回去`, (n: number) => `${many(n, "place")} can’t go back`],
  rest: [(n: number) => `存回其餘 ${n} 處`, (n: number) => (n === 1 ? "Save the other change" : `Save the other ${many(n, "change")}`)],
  left: [(n: number) => `${n} 處仍是原來的樣子`, (n: number) => `${many(n, "place")} left as in the original`],
});
