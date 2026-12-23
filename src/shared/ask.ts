import { open, save } from "@tauri-apps/plugin-dialog";

let asked = 0;
/** 系統的選檔視窗正開著 */
export const asking = () => asked > 0;

async function during<T>(answer: Promise<T>) {
  asked++;
  try {
    return await answer;
  } finally {
    asked--;
  }
}
export const pick: typeof open = (options) => during(open(options));
export const saveAs: typeof save = (options) => during(save(options));
