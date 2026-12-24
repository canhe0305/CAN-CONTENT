import { words } from "../../shared/language";

export const say = words({
  name: ["內置瀏覽器", "Built-in browser"],
  about: ["在正文右邊開網頁，邊看文件邊填表、複製過去。文件裡的連結也在這裡打開。", "Opens web pages beside your text, so you can fill in forms and copy across. Links in your document open here too."],
  note: [
    "會連網。登入狀態留在這台電腦，和你平常的瀏覽器分開，要各自登入。「用 Google 登入」、通行密鑰與視訊不能用，這時按 ↗ 改用預設瀏覽器。",
    "Goes online. Sign-ins stay on this computer, separate from your usual browser. “Sign in with Google”, passkeys and video calls don’t work here; use ↗ to switch to your default browser.",
  ],
  web: ["網頁", "Web"],
  address: ["網址或搜尋", "Address or search"],
  back: ["上一頁", "Back"],
  forward: ["下一頁", "Forward"],
  reload: ["重新載入", "Reload"],
  outside: ["用預設瀏覽器打開", "Open in default browser"],
  close: ["關閉網頁", "Close page"],
  lost: ["這個網頁打不開", "This page couldn’t be opened"],
  saved: [(name: string) => `已下載到「下載」：${name}`, (name: string) => `Saved to Downloads: ${name}`],
  unsaved: [(name: string) => `沒下載成功：${name}`, (name: string) => `Couldn’t download ${name}`],
  engine: ["搜尋用", "Search with"],
  forget: ["登出所有網站", "Sign out of every site"],
  sure: ["確定登出並清除？", "Sign out and clear?"],
  forgot: ["已清除", "Cleared"],
});
