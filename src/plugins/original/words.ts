import { many, words } from "../../shared/language";

export const say = words({
  name: ["Word 原檔", "Word original"],
  back: ["存回原來的 Word", "Save back to original Word"],
  notKept: [(name: string, why: string) => `沒有留下 ${name} 的原檔：${why}`, (name: string, why: string) => `Couldn’t keep the original of ${name}: ${why}`],
  stuck: [(n: number) => `${n} 處放不回去`, (n: number) => `${many(n, "place")} can’t go back`],
  rest: [(n: number) => `存回其餘 ${n} 處`, (n: number) => (n === 1 ? "Save the other change" : `Save the other ${many(n, "change")}`)],
  left: [(n: number) => `${n} 處仍是原來的樣子`, (n: number) => `${many(n, "place")} left as in the original`],
});
