// playwright-core：專案裝了就用專案的，不然用這台電腦 npx 抓過的
const fs = require("fs"), path = require("path"), os = require("os");
const find = () => {
  try { return require("playwright-core"); } catch {}
  const npx = path.join(os.homedir(), ".npm/_npx");
  for (const d of fs.existsSync(npx) ? fs.readdirSync(npx) : []) {
    const at = path.join(npx, d, "node_modules/playwright-core");
    if (!fs.existsSync(at)) continue;
    const p = require(at);
    if (fs.existsSync(p.webkit.executablePath())) return p;
  }
  console.error("沒有測試用的瀏覽器。先執行：npx playwright install webkit");
  process.exit(1);
};
module.exports = find();
