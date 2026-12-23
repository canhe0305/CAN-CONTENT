import { expect, test } from "vitest";
import { weave } from "../src/shared/weave";

test("both sides wrote at the end: both stay, each its own paragraph, one date", () => {
  const base = "# Daily\n\n## 2026 年 12 月 22 日\n\n昨天\n";
  const day = "\n## 2026 年 12 月 23 日\n\n";
  expect(weave(base, `${base}${day}甲句`, `${base}${day}乙句\n`)).toBe(`${base}${day}甲句\n\n乙句`);
});

test("cleared elsewhere while a new line is being written: the new line stays", () => {
  expect(weave("# Daily\n\n舊的\n", "# Daily\n\n舊的\n\n新的", "# Daily\n")).toMatch(/^# Daily\n+新的$/);
});

test("nothing either side adds is ever lost", () => {
  let seed = 11;
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let k = 0; k < 2000; k++) {
    const lines = Array.from({ length: 1 + rand(6) }, (_, i) => `原${i}`);
    const change = (tag: string) => {
      const out = [...lines];
      const added: string[] = [];
      for (let i = 0; i <= rand(3); i++) {
        const word = [...tag][i];
        added.push(word);
        if (rand(2) && out.length) out.splice(rand(out.length + 1), 0, word);
        else if (rand(2) && out.length) out[rand(out.length)] += word;
        else out.push(word);
      }
      return [out.join("\n\n"), added] as const;
    };
    const [[mine, a], [theirs, b]] = [change("天地玄黃"), change("宇宙洪荒")];
    const got = weave(lines.join("\n\n"), mine, theirs);
    for (const w of [...a, ...b]) expect(got.split(w)).toHaveLength(2);
  }
});

test("a sentence finished elsewhere stays one sentence", () => {
  expect(weave("# Daily\n\n今天去看", "# Daily\n\n今天去看\n\n", "# Daily\n\n今天去看展覽")).toBe("# Daily\n\n今天去看展覽");
  expect(weave("# Daily\n\n今天去看", "# Daily\n\n今天去看\n\n我", "# Daily\n\n今天去看展覽")).toBe("# Daily\n\n今天去看展覽\n\n我");
});

test("a space or an empty list item being typed survives", () => {
  expect(weave("# D\n\n原文 a", "# D\n\n原文 a hello ", "# D\n\n原文改 a")).toBe("# D\n\n原文改 a hello ");
  expect(weave("# D\n\n- 甲", "# D\n\n- 甲\n- ", "# D\n\n- 甲\n\n乙")).toBe("# D\n\n- 甲\n- \n\n乙");
});

test("what both sides already have is not doubled, and an empty date is not repeated", () => {
  expect(weave("# D\n\n甲", "# D\n\n同一段\n\n甲", "# D\n\n甲\n\n同一段").split("同一段")).toHaveLength(2);
  const [d1, d2] = ["## 2026 年 12 月 21 日", "## 2026 年 12 月 23 日"];
  expect(weave("# D", `# D\n\n${d2}\n\n${d1}\n\n舊\n\n${d2}\n\n新`, "# D\n\n別").split(d2)).toHaveLength(2);
  expect(weave("# D\n\nhello", "# D\n\nhello ", "# D\n\nhello\n\nother")).toBe("# D\n\nhello \n\nother");
});
