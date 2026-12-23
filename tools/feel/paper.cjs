// open({label:"main"|"note", scheme, text, delay, width, height, port}) → {b, page, errors, disk(), other(text) 別的視窗接著寫, ms(f) 動作到畫面的毫秒}
const { webkit } = require("./browser.cjs");
exports.open = async ({ label = "main", scheme = "light", text = "# Daily\n\n## 2026 年 12 月 21 日\n\n前天看展的筆記，牆面用回收木料搭成。\n", delay = 0, width = 1200, height = 800, port = +process.env.PORT } = {}) => {
  const b = await webkit.launch(); const page = await b.newPage({ viewport: { width, height }, colorScheme: scheme, locale: "zh-TW" }); page.setDefaultTimeout(5000);
  const errors = []; page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.addInitScript(({ label, start, delay }) => {
    let text = start, n = 0, cb = []; const on = {}; window.calls = [];
    const R = "/d/Daily", D = new Date(), MARK = `## ${D.getFullYear()} 年 ${D.getMonth() + 1} 月 ${D.getDate()} 日`, sha = () => "s" + n, ok = (from) => ({ root: R, text, sha: sha(), from });
    const doc = (t, root, s) => ({ root, name: root.split("/").pop(), main: { text: t, sha: s }, slides: { text: null, sha: null }, slides_error: null });
    const append = (t) => { text = (text || "# Daily\n").trimEnd() + (text.includes(MARK) ? "" : "\n\n" + MARK) + "\n\n" + t + "\n"; n++; };
    window.disk = () => text; window.other = (t) => { append(t); for (const h of on.daily || []) cb[h]({ payload: ok("elsewhere") }); }; window.fire = (e) => (on[e] || []).forEach((h) => cb[h]({ payload: null }));
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label } }, transformCallback: (f) => cb.push(f) - 1,
      convertFileSrc: () => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#9ab"/></svg>') + '#',
      invoke: async (c, a) => { window.calls.push(c); if (c === "plugin:event|listen") return (on[a.event] ||= []).push(a.handler);
        if (delay && c.startsWith("daily")) await new Promise((r) => setTimeout(r, delay));
        if (c === "daily_save" || (c === "save" && a.root === R)) { if (a.base !== sha()) return { status: "conflict", text, sha: sha() }; text = a.text; n++; return { status: "saved", sha: sha() }; }
        if (c === "save") return { status: "saved", sha: "m" + ++n };
        if (c === "daily_add") { append(a.text); return ok(label); } if (c === "daily_clear") { const was = text; text = "# Daily\n"; n++; return { ...ok(label), was }; }
        if (c === "daily_fetch") { await new Promise((r) => setTimeout(r, 300)); if (a.url.includes("bad")) throw "下載失敗"; return "_assets/img-aaaaaaaa.png"; }
        return { daily: ok(label), daily_open: R, daily_image: "_assets/img-bbbbbbbb.png", daily_use: "_assets/img-copied00.png", daily_board: window.board ?? null, daily_source: null, open_project: a?.path === R ? doc(text, R, sha()) : doc("# 工作坊\n\n這是正在寫的正文。\n\n第二段。\n", "/d/文章", "m"), import_scan: [], analyze: { blocks: [], stats: { words: 9, minutes: 1 }, links: [] }, libraries: [{ path: "/d", name: "d", missing: false, current: true }], papers: [], history: [], hotkey: true, initial_path: "/d/文章" }[c] ?? (c in { daily_board: 1, daily_source: 1, note_hide: 1 } ? null : 1); } };
  }, { label, start: text, delay });
  await page.goto(`http://localhost:${port}`); await page.waitForSelector(".cm-line");
  const ms = async (f) => { await page.evaluate(() => { window.__at = 0; window.__o?.disconnect(); for (const k of ["keydown", "beforeinput"]) addEventListener(k, () => (window.__t ||= performance.now()), { capture: true, once: true }); addEventListener("pointerdown", () => (window.__t ||= performance.now()), { capture: true, once: true }); window.__t = 0; window.__o = new MutationObserver(() => { window.__o.disconnect(); requestAnimationFrame(() => setTimeout(() => (window.__at = performance.now()))); }); window.__o.observe(document.body, { subtree: true, childList: true, characterData: true }); }); await f(); await page.waitForTimeout(120); return page.evaluate(() => Math.round(window.__at - window.__t)); };
  return { b, page, errors, ms, disk: () => page.evaluate(() => window.disk()), other: (t) => page.evaluate((t) => window.other(t), t) };
};
