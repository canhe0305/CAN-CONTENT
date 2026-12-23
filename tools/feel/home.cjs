const { webkit } = require("./browser.cjs");
const init = () => {
  const names = ["Daily", "Workshop Document", "資料流設計", "一份名字很長很長的文件用來看頂欄會不會撞在一起 With English Too", "展覽筆記", "Unity"];
  const body = (n) => Array.from({ length: 22 }, (_, k) => (k % 6 === 4 ? `## 第 ${k} 節` : `這是第 ${n} 份的第 ${k} 段。系統先讀取正文並切成頂層區塊，為每個區塊計算哈希，再決定要不要採用。An end-to-end workflow.`)).join("\n\n");
  const docs = Object.fromEntries(names.map((n, i) => ["/d/" + i, `# ${n}\n\n${i === 4 ? "| 甲甲甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n\n" : ""}${body(i)}\n`]));
  const slides = JSON.stringify({ schema_version: 1, slides: [{ id: "s-001", title: "封面標題", layout: "text", mode: "custom", body: "第一點的文字", notes: "備註內容" }, { id: "s-002", title: "二" }] });
  let bin = Array.from({ length: 70 }, (_, i) => ({ path: `_assets/image-with-a-rather-long-name-${i}.png`, bytes: 48000 + i * 9000, usage: i < 60 ? "orphan" : i < 66 ? "history" : "active" }));
  window.calls = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.fire = (n) => window.cbs[window.ev[n]]({ event: n, payload: null, id: 1 });
  window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } }, transformCallback: (f) => ((window.cbs ||= []).push(f), window.cbs.length - 1), convertFileSrc: (x) => x,
    invoke: async (c, a) => { window.calls.push(c); if (c === "plugin:event|listen") { (window.ev ||= {})[a.event] = a.handler; return 1; }
      if (/^plugin:dialog/.test(c)) return new Promise((r) => (window.answer = r));
      if (window.failing && c === window.failing) throw "磁碟滿了";
      if (c === "history") return Array.from({ length: 32 }, (_, i) => ({ id: "h" + i, label: "", created: Date.now() - i * 1e6, restorable: true }));
      if (c === "audit_assets") return bin; if (c === "discard_assets") { bin = bin.filter((x) => !Object.values(a)[0].includes(x.path)); return 60; } if (c === "compact_history") return 12;
      if (c === "import_scan") return ["/d/x.md"]; if (c === "import_parse") return [];
      if (c === "papers") return Object.entries(docs).map(([path, text]) => ({ path, name: names[path.slice(3)] || "x", text: text.slice(0, 1500), cover: "", modified: Date.now() }));
      if (c === "libraries") return [{ path: "/d", name: "文件", missing: false, current: true }];
      if (c === "open_project") return { root: a.path, name: "x", main: { text: docs[a.path] ?? null, sha: "s" }, slides: { text: slides, sha: "t" }, slides_error: null };
      if (c === "save") return { status: "saved", sha: "x" + Math.random() };
      if (c === "analyze") return { blocks: [], links: [], stats: { words: 12345, minutes: 4 } };
      if (c === "initial_path") return null; if (c === "daily") return { root: "/d/0", text: "昨天的字\n", sha: "s" }; if (c === "places") return []; if (c === "browse") return { path: "/d", trail: [{ name: "d", path: "/d", document: false }], folders: [], files: [] };
      return 1; } };
};
let bad = 0; const ok = (n, v, x = "") => { if (!v) bad++; console.log(v ? "好" : "壞", n, v ? "" : x); };
const open = async (b, { w = 1000, h = 640, scheme = "light", locale = "zh-TW", port = +process.env.PORT, doc } = {}) => { const p = await b.newPage({ viewport: { width: w, height: h }, colorScheme: scheme, locale }); p.setDefaultTimeout(4000); p.on("pageerror", (e) => (bad++, console.log("ERR", String(e)))); await p.addInitScript(init); await p.goto("http://localhost:" + port); await p.evaluate(() => document.documentElement.classList.add("mac")); await p.waitForSelector(".paper"); if (doc !== undefined) { await p.click(`.paper[data-path="/d/${doc}"]`); await p.waitForTimeout(700); } return p; };
/** 叫出設置；page 是左邊那一頁的名字 */
const set = async (p, n = "settings", page) => { await p.evaluate((n) => window.fire(n), n); await p.waitForTimeout(120); if (page) { await p.click(`dialog.settings [role=tab] >> text=${page}`); await p.waitForTimeout(60); } };
module.exports = { webkit, open, set, ok, bad: () => bad, dir: process.env.OUT };
