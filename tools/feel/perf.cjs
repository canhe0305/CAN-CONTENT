// 打字、開投影片、換頁、捲動時主執行緒最長停頓（ms）；接真的檔案邏輯
const { open } = require("./real.cjs"); const fs = require("fs"); const port = +process.env.PORT;
const para = "系統先讀取正文並切成頂層區塊，為每個區塊計算**標準化**的哈希，接著與投影清單裡記錄的哈希比對。";
const make = (n, pages) => { const t = Array.from({ length: n }, (_, k) => k % 20 === 0 ? `## 第 ${k / 20} 節` : k % 50 === 7 ? "| 甲 | 乙 |\n|---|---|\n| 1 | 2 |" : `第 ${k} 段。${para}${para}`);
  return { md: "# 長文\n\n" + t.join("\n\n") + "\n", deck: { schema_version: 1, title: "", aspect: "16:9", slides: Array.from({ length: pages }, (_, k) => ({ id: "s-" + String(k + 1).padStart(3, "0"), title: "頁 " + k, mode: "distill", layout: "text", body: t[k * 5 + 1] + "\n\n" + t[k * 5 + 2] })) } }; };
(async () => {
  const out = {};
  for (const [name, n, pages] of [["一般(300段/30頁)", 300, 30], ["很長(3000段/120頁)", 3000, 120]]) {
    const dir = `${process.env.OUT}/proj/perf${port}-${n}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const m = make(n, pages); fs.writeFileSync(dir + "/main.md", m.md); fs.writeFileSync(dir + "/slides.json", JSON.stringify(m.deck));
    const { page, errors, close } = await open(dir, { port, width: 1360, height: 860 }); page.setDefaultTimeout(15000);
    await page.evaluate(() => { window.__gaps = []; let l = performance.now(); const c = new MessageChannel(); c.port1.onmessage = () => { const t = performance.now(); if (t - l > 6) window.__gaps.push(t - l); l = t; setTimeout(() => c.port2.postMessage(0), 0); }; c.port2.postMessage(0); });
    const r = (out[name] = {});
    const step = async (k, f, wait = 900) => { await page.waitForTimeout(300); await page.evaluate(() => (window.__gaps = [])); await f(); await page.waitForTimeout(wait); const g = await page.evaluate(() => window.__gaps); r[k] = `最長 ${Math.max(0, ...g).toFixed(0)}　合計 ${g.filter((x) => x > 16).reduce((a, b) => a + b, 0).toFixed(0)}`; };
    const type = async () => { for (let i = 0; i < 10; i++) { await page.evaluate(() => document.execCommand("insertText", false, "字")); await page.waitForTimeout(40); } };
    await page.locator(".cm-line").nth(4).click(); await step("打字", type);
    await step("開投影片", () => page.click("header >> text=投影片"));
    await page.locator(".cm-line").nth(4).click(); await step("開著投影片打字", type);
    await step("換頁", () => page.locator(".thumb").nth(2).click({ position: { x: 5, y: 5 } }));
    await step("捲正文", async () => { for (let i = 0; i < 20; i++) { await page.evaluate(() => (document.querySelector(".cm-scroller").scrollTop += 300)); await page.waitForTimeout(16); } }, 300);
    await step("捲投影片", async () => { for (let i = 0; i < 20; i++) { await page.evaluate(() => (document.querySelector(".deck").scrollTop += 300)); await page.waitForTimeout(16); } }, 300);
    await step("開歷史", () => page.evaluate(() => window.fire("go-back")));
    if (errors.length) r.errors = errors.slice(0, 2); await close();
  }
  console.log(JSON.stringify(out, null, 1)); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
