const { webkit } = require("./browser.cjs");
const { spawn } = require("child_process");
const fs = require("fs");
const readline = require("readline");
/** 開一個專案資料夾；回傳頁面 */
exports.open = async (dir, { dark = false, width = 1200, height = 768, port = +process.env.PORT } = {}) => {
  const core = spawn(process.env.BRIDGE, [dir]);
  core.stderr.pipe(process.stderr);
  const wait = new Map();
  let n = 0;
  readline.createInterface({ input: core.stdout }).on("line", (l) => { const r = JSON.parse(l); wait.get(r.id)(r); wait.delete(r.id); });
  const call = (cmd, args) => new Promise((ok, no) => { const id = ++n; wait.set(id, (r) => ("err" in r ? no(new Error(r.err)) : ok(r.ok))); core.stdin.write(JSON.stringify({ id, cmd, args }) + "\n"); });
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: dark ? "dark" : "light", locale: "zh-TW", deviceScaleFactor: +(process.env.DPR || 1) });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.exposeFunction("__core", call);
  await page.addInitScript((dir) => {
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: (f) => { (window.__cbs ||= []).push(f); return window.__cbs.length; },
      convertFileSrc: () => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#9ab"/><circle cx="200" cy="100" r="70" fill="#dca"/></svg>#'),
      invoke: async (cmd, args) => (cmd === "plugin:event|listen" && args.event === "external" ? ((window.__emit = (event) => window.__cbs[args.handler - 1]({ payload: { root: dir, event } })), 1) : cmd.startsWith("plugin:") ? 1 : cmd === "initial_path" ? dir : cmd === "import_scan" ? [] : window.__core(cmd, args)),
    };
  }, dir);
  await page.goto(`http://localhost:${port}`);
  await page.waitForSelector(".cm-line");
  await page.waitForTimeout(500);
  return { page, errors, call, close: async () => { await browser.close(); core.kill(); } };
};
/** 長文件：400 段、表格、圖片、清單；舊版本改了一部分 */
exports.big = (dir) => {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const para = (i) => `第${i}段的內容，系統先讀取正文並切成頂層區塊，為每個區塊計算**標準化**的哈希，接著與投影清單裡記錄的哈希比對，編號${i * 7919 % 1000}。內容沒有變動時安靜通過，語義改變時才亮起提示，讓講者決定是否採用新的原文，見[說明](#s${i})。`;
  const make = (old) => Array.from({ length: 400 }, (_, i) => i % 20 === 0 ? `## 第 ${i / 20 + 1} 節` : i % 20 === 5 ? "| 階段 | 耗時 |\n|---|---|\n" + Array.from({ length: 12 }, (_, k) => `| 步驟 ${i}-${k} | ${k} ms |`).join("\n") : i % 20 === 9 ? `![圖${i}](_assets/a${i}.png)` : old && i % 3 === 0 ? para(i).replace("安靜通過", "不會打擾你") : para(i)).join("\n\n") + "\n";
  return { now: make(false), old: make(true) };
};
