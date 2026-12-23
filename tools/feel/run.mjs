// 手感測試：打包介面、開一個本機網址、在 WebKit 裡操作一遍。
//   pnpm feel              全部
//   pnpm feel trip flow    只跑這幾個
// 圖片與暫存都在 target/feel，不進版本
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "../..");
const out = join(root, "target/feel");
const dist = join(out, "dist");
const GROUPS = [["leaf", "trip", "flow", "pad", "bond", "original"], ["agent"], ["quick"], ["perf"]]; // 量時間的各自跑，才不會互相拖慢
const only = process.argv.slice(2);
const unknown = only.filter((n) => !GROUPS.flat().includes(n));
if (unknown.length) throw new Error(`沒有 ${unknown.join("、")}；有 ${GROUPS.flat().join("、")}`);
const groups = GROUPS.map((g) => g.filter((n) => !only.length || only.includes(n)));

mkdirSync(out, { recursive: true });
execFileSync("pnpm", ["exec", "vite", "build", "--outDir", dist, "--emptyOutDir", "--logLevel", "error"], { cwd: root, stdio: "inherit" });
const env = { ...process.env, OUT: out };
if (groups.flat().some((n) => n === "bond" || n === "perf")) {
  execFileSync("cargo", ["build", "--release", "-q", "-p", "can-content-core", "--example", "bridge"], { cwd: root, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: join(root, "target") } });
  env.BRIDGE = join(root, "target/release/examples/bridge");
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json" };
const server = createServer((q, r) => {
  const path = decodeURIComponent(new URL(q.url, "http://x").pathname);
  const file = join(dist, path === "/" ? "index.html" : path);
  if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(r);
});
await new Promise((ok) => server.listen(0, "localhost", ok));
env.PORT = String(server.address().port);

const run = (name) =>
  new Promise((ok) => {
    const p = spawn(process.execPath, [join(here, `${name}.cjs`)], { cwd: out, env });
    let text = "";
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (text += d));
    p.on("close", (code) => {
      const bad = code !== 0 || /^(壞 |ERR|FAIL)/m.test(text);
      console.log(`\n── ${name} ${bad ? "✗" : "✓"}\n${text.trim()}`);
      ok(bad);
    });
  });
const bad = [];
for (const g of groups) bad.push(...(await Promise.all(g.map(run))));
server.close();
const n = bad.filter(Boolean).length;
console.log(n ? `\n${n} 組有問題` : "\n全部通過");
process.exit(n ? 1 : 0);
