import { useCallback, useState } from "react";
import type { Wanted } from "../home/Browse";
import { api, DOCUMENTS } from "../shared/api";
import { pick as pickFolder } from "../shared/ask";
import { say } from "../shared/language";
import type { Desk, Fail } from "./desk";

type Needs = Pick<Desk, "project"> & {
  openPath: (path: string) => Promise<boolean>;
  importAs: (paths: string[]) => Promise<void>;
  goHome: () => Promise<void>;
  loadFolders: () => Promise<void>;
  fail: Fail;
};

/** 選位置：打開或新建資料夾、挑要匯入的檔案 */
export function useFolders({ project, openPath, importAs, goHome, loadFolders, fail }: Needs) {
  /** 正在選位置 */
  const [browsing, setBrowsing] = useState<Wanted | null>(null);
  const choose = useCallback(() => setBrowsing("folder"), []);
  /** 裝文件的資料夾就換過去；本身是一份文件就打開它 */
  const openFolder = useCallback(async (path: string) => {
    setBrowsing(null);
    try {
      if (!(await api.isLibrary(path))) return void (await openPath(path));
      await api.enterLibrary(path);
      await (project.current ? goHome() : loadFolders());
    } catch (e) {
      fail(e);
    }
  }, [fail, goHome, loadFolders, openPath]);
  const newFolder = async (parent: string, name: string) => {
    await api.newLibrary(parent, name);
    setBrowsing(null);
    await (project.current ? goHome() : loadFolders());
  };
  const importFiles = async (paths: string[]) => {
    setBrowsing(null);
    if (paths.length) await importAs(paths);
  };
  /** 系統的視窗：可以一次選好幾個檔案 */
  const bySystem = async () => {
    const want = browsing;
    setBrowsing(null);
    if (want === "file") return void (await importFiles((await pickFolder({ multiple: true, title: say.import, filters: DOCUMENTS })) ?? []));
    const path = await pickFolder({ directory: true, title: say.openFolder });
    if (path) await openFolder(path);
  };

  return { browsing, setBrowsing, choose, openFolder, newFolder, importFiles, bySystem };
}
