import { language } from "./language";

const two = (n: number) => String(n).padStart(2, "0");
/** 今天，以這台電腦的時間為準 */
export const today = () => ((d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`)(new Date());

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** 內文裡的日期，兩種寫法都認得，不論現在說哪種話；和 Rust 的 `daily.rs` 一樣 */
export const DATE = `## (?:\\d+ 年 \\d+ 月 \\d+ 日|(?:${MONTHS.join("|")}) \\d+, \\d+)`;
export const MARK = new RegExp(`^${DATE}$`);
/** 新寫下的日期用現在說的話；已經寫下的不改 */
export const markOf = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return language() !== "zh" ? `## ${MONTHS[m - 1]} ${d}, ${y}` : `## ${y} 年 ${m} 月 ${d} 日`;
};
/** 這一行是哪一天，例如 2026-12-23；不是日期就是 null */
export function dayOf(line: string): string | null {
  if (!MARK.test(line)) return null;
  const n = line.match(/\d+/g)!;
  const [y, m, d] = n.length === 3 ? n : [n[1], MONTHS.findIndex((x) => line.startsWith(`## ${x} `)) + 1, n[0]];
  return `${Number(y)}-${two(Number(m))}-${two(Number(d))}`;
}

/** 今天收的那些 */
export function todayOf(text: string, day: string) {
  const lines = text.split("\n");
  const at = lines.findLastIndex((l) => dayOf(l) === day);
  return at < 0 ? "" : lines.slice(at + 1).join("\n");
}

/** 停在今天、可以接著寫的樣子：同一天只有一個日期 */
export function dated(text: string, day: string) {
  const now = (text.trim() ? text : "# Daily").trimEnd();
  const last = now.split("\n").findLast((l) => MARK.test(l));
  return last && dayOf(last) === day ? `${now}\n\n` : `${now}\n\n${markOf(day)}\n\n`;
}
