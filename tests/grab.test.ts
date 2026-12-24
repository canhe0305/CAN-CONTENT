// @vitest-environment jsdom
import { expect, test } from "vitest";
import { fromPlain, toMarkdown } from "../src/shared/paste";

const md = (html: string) => toMarkdown(html, (src) => `![](${src})`);
test("what is dragged in from a web page keeps its shape", () => {
  expect(md(`<meta charset="utf-8"><h1>標題</h1><p>一段 <b>粗</b>、<a href="https://a.b/c d">連結</a>。</p><ul><li>一</li><li>二<ul><li>二之一</li></ul></li></ul><ol><li>甲</li><li>乙</li></ol>`)).toBe(
    "## 標題\n\n一段 **粗**、[連結](https://a.b/c%20d)。\n\n- 一\n- 二\n  - 二之一\n\n1. 甲\n2. 乙",
  );
  expect(md(`<div>甲<div>乙</div><img src="https://a/b.png"></div>`)).toBe("甲\n\n乙\n\n![](https://a/b.png)");
  expect(md(`<table><tr><th>名</th><th>值|</th></tr><tr><td>a</td><td><p>1</p></td></tr></table>`)).toBe("| 名 | 值\\| |\n| --- | --- |\n| a | 1 |");
  expect(md(`<pre>a\n  b</pre><blockquote><p>引</p><p>言</p></blockquote>`)).toBe("```\na\n  b\n```\n\n> 引\n>\n> 言");
  expect(md(`<script>x</script><style>y</style><a href="javascript:1">不連</a>`)).toBe("不連");
});
test("Word and Google Docs have their own ways", () => {
  expect(md(`<p class="MsoListParagraph"><span>·<span>&nbsp;&nbsp;&nbsp;</span></span>一</p><p class="MsoListParagraph"><span>·<span>&nbsp; </span></span>二</p><p>完<o:p></o:p></p>`)).toBe("- 一\n- 二\n\n完");
  expect(md(`<b style="font-weight:normal"><p><span style="font-weight:700">重點</span><span>說明</span></p></b>`)).toBe("**重點**說明");
});
test("plain text: marks stay literal, lines become passages, a link becomes a link", () => {
  expect(md("<p># 不是標題 a*b [x] snake_case</p>")).toBe("\\# 不是標題 a\\*b \\[x\\] snake_case");
  expect(fromPlain("一\r二\v三")).toBe("一\n\n二\n\n三");
  expect(fromPlain("- 一\n- 二")).toBe("- 一\n- 二");
  expect(fromPlain("https://www.a.b/c(1)")).toBe("[a.b/c(1)](https://www.a.b/c%281%29)");
});
