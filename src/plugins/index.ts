import { agent } from "./agent";
import type { Extra } from "../shared/extra";
import { original } from "./original";
import { isOn, type Filed, type Imported, type Opened, type Plugin } from "./plugin";

/** 有哪些插件，依設置裡的順序。多一個就是多一個資料夾，再加進這一行 */
export const PLUGINS: Plugin[] = [agent, original];

type Fail = (e: unknown) => void;

/**
 * 匯入之後，打開的插件一個接一個做，回傳有沒有動到正文。
 * 一個出錯不擋下一個；still 說還是不是同一份文件，離開了就不再往下做。
 */
export async function afterImport(now: Imported, still: () => boolean, fail: Fail): Promise<boolean> {
  let did = false;
  for (const plugin of PLUGINS) {
    if (!plugin.afterImport || !isOn(plugin.id) || !still()) continue;
    try {
      did = (await plugin.afterImport(now)) || did;
    } catch (e) {
      fail(e);
    }
  }
  return did;
}

/** 匯入寫好之後，一個接一個；回傳沒做成的原因，匯入照常 */
export async function filed(now: Filed): Promise<string[]> {
  const lost: string[] = [];
  for (const plugin of PLUGINS) if (plugin.filed && isOn(plugin.id)) await plugin.filed(now).catch((e) => lost.push(String(e)));
  return lost;
}

/** 匯出選單要多哪幾項；沒有插件會多就是 null，選單不必等 */
export function moreExports(now: Opened, fail: Fail): Promise<Extra[]> | null {
  const asked = PLUGINS.filter((p) => p.exports && isOn(p.id));
  if (!asked.length) return null;
  return Promise.all(asked.map((p) => p.exports!(now).catch((e) => (fail(e), [])))).then((all) => all.flat());
}
