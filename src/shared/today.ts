const two = (n: number) => String(n).padStart(2, "0");
/** 今天，以這台電腦的時間為準 */
export const today = () => ((d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`)(new Date());

/** 內文裡的日期，和 Rust 那邊寫下的一樣 */
export const MARK = /^## (\d+) 年 (\d+) 月 (\d+) 日$/;
export const markOf = (day: string) => `## ${day.split("-").map(Number).map((n, i) => `${n} ${"年月日"[i]}`).join(" ")}`;

/** 今天收的那些 */
export function todayOf(text: string, day: string) {
  const mark = `\n${markOf(day)}\n`;
  const at = `\n${text}`.lastIndexOf(mark);
  return at < 0 ? "" : `\n${text}`.slice(at + mark.length);
}

/** 停在今天、可以接著寫的樣子：同一天只有一個日期 */
export function dated(text: string, day: string) {
  const now = (text.trim() ? text : "# Daily").trimEnd();
  const mark = markOf(day);
  return now.split("\n").findLast((l) => MARK.test(l)) === mark ? `${now}\n\n` : `${now}\n\n${mark}\n\n`;
}
