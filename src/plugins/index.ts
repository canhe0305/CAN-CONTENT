import { agent } from "./agent";
import { isOn, type Imported, type Plugin } from "./plugin";

/** 有哪些插件，依設置裡的順序。多一個就是多一個資料夾，再加進這一行 */
export const PLUGINS: Plugin[] = [agent];

/**
 * 匯入之後，打開的插件一個接一個做，回傳有沒有動到正文。
 * 一個出錯不擋下一個；still 說還是不是同一份文件，離開了就不再往下做。
 */
export async function afterImport(now: Imported, still: () => boolean, fail: (e: unknown) => void): Promise<boolean> {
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
