# 加一個插件

插件是跟著 App 一起出的一段程式，可以在設置裡開關，預設關著。不會從外面載入別人的程式。

## 要碰的地方

| 檔案 | 做什麼 |
|---|---|
| `src/plugins/<id>/` | 新資料夾，插件的全部 |
| `src/plugins/index.ts` | import 一行，`PLUGINS` 加一個名字 |
| `AGENTS.md` | 檔案說明的「插件」加一行，檔名寫成 `<id>/index.ts` |
| `tests/<id>.test.ts` | 它自己的測試 |

設置的外框、`App.tsx`、`shared/language.ts`、樣式都不用動。開關、記住開著沒有、打開才執行，由 `Plugins.tsx`、`plugin.ts` 與 `index.ts` 負責。

`<id>` 用小寫英文字母，和資料夾同名。它也是 localStorage 的名字，出過版就不能改。

## 最小的例子

匯入後把「• 」開頭的行改成清單。兩個檔案：

`src/plugins/bullets/words.ts`

```ts
import { many, words } from "../../shared/language";

export const say = words({
  name: ["匯入時把圓點改成清單", "Turn bullets into lists on import"],
  about: ["匯入後把「• 」開頭的行改成真正的清單。", "Turns lines starting with “• ” into real lists after an import."],
  note: ["不連網。", "Stays offline."],
  done: [(n: number) => `已改 ${n} 處`, (n: number) => `Changed ${many(n, "place")}`],
});
```

`src/plugins/bullets/index.ts`

```ts
import type { Plugin } from "../plugin";
import { say } from "./words";

export const bullets: Plugin = {
  id: "bullets",
  name: () => say.name,
  about: () => say.about,
  note: () => say.note,
  async afterImport({ editor, old, notify }) {
    const before = new Set(old.split("\n"));
    const tidy = editor.tidy();
    for (const { 0: line, index } of editor.text().matchAll(/^• .*$/gm))
      if (!before.has(line)) await tidy.apply({ at: index, before: line, after: `- ${line.slice(2)}` });
    // 離開了這份文件，或已經按 ⌘Z 收回
    if (!tidy.working) return false;
    await tidy.finish();
    if (tidy.count) notify(say.done(tidy.count), () => tidy.undo());
    return tidy.count > 0;
  },
};
```

再到 `src/plugins/index.ts` 登記：

```ts
import { bullets } from "./bullets";
export const PLUGINS: Plugin[] = [agent, bullets];
```

## 需要更多的時候

- **描述與註明**：每個插件都要有，畫在開關旁邊。`about` 一句話說做什麼；`note` 說打開前該知道的：先說連不連網，再說花不花錢、東西留在哪裡、做不到什麼。
- **自己的選項**：加 `Options` 元件，打開後才畫。每一列用 `shared/Setting.tsx` 的 `Setting`，要選的用 `Pick`；`input`、`button`、`p` 已經有樣子。要記住的用 `remember(id, 預設)`。寫法看 `agent/Options.tsx`。
- **匯入寫好、畫面換過去之前**：`filed({ root, files })`。`files` 是字進了正文的檔案；匯入視窗等它做完才收，所以要快。丟出的錯會接在「已匯入」後面說，匯入照常。剛讀的內容只留到視窗收起。
- **匯出選單多幾項**：`exports({ root })` 回傳 `Extra`（`shared/extra.ts`），每次打開選單都會問，只做馬上有答案的事。`title` 是選單上的字；同名的有好幾項時，`title` 變成小標題，用 `item` 挑。選了才叫 `check`，可以慢；做不到的回傳 `Stuck`，選單會逐處列出、點了到那一段，`rest` 是「其餘照做」的字。`write` 寫檔，回傳接在「已匯出」後面的一句。寫法看 `original/back.ts`。
- **在正文裡叫得出來**：`Summon` 元件，選完字、按 ⌘J 或右鍵時畫出來。`quiet` 是自己出現的，先不要搶鍵盤。現在只有一個插件能有。`editor.aim()` 說的是哪一段。
- **正文右邊的一欄**：`beside`，頂欄多一個同名的按鈕，開著時畫 `View`；`links` 是把文件裡的網址也交給它。現在只有一個插件能有。原生的東西會蓋住 App 畫的一切，要照 `browser/seat.ts` 讓開。
- **新的時機**：`plugin.ts` 的 `Plugin` 加一個可有可無的函式，`index.ts` 仿照 `afterImport` 寫一個跑過全部的，再由 App 在那一刻叫它。有插件真的要用才加。
- **桌面命令、連網、金鑰**：照 `AGENTS.md`「新增一個桌面命令」。金鑰只進系統的鑰匙圈，看 `src-tauri/src/agent.rs`。
- **要說的話**：`notify` 等事情做完再叫。一開始就說的，會被「已匯入」蓋掉。

## 絕對不能

- 沒有被要求就改使用者的字，或在 `main.md` 加記號。（只有從 `Summon` 叫出來、使用者說了要怎麼改的那一段可以改字，寫法看 `agent/write.ts`：先給使用者看改了哪裡，答應了才 `replacing()` 留底再動手。）只透過 `editor.tidy()` 動排法，這樣使用者正在寫的地方不會被碰，⌘Z 也能一次收回。`tidy()` 不替你檢查字有沒有變；內容由模型決定時，要像 `crates/core/src/tidy.rs` 那樣逐字比對。
- 動 `old` 裡本來就有的內容。
- 沒打開就連網。會把文字送出去的，要在 `Options` 裡寫明送給誰。
- 用 `shared`、`editor` 以外的區，或用另一個插件；外面也不能直接用插件裡面的檔案。
- 只寫一種語言。畫面上的字都放 `words.ts`，函式的參數只用數字與字串。
- 在視窗裡加按鈕、分割線或說明句（`about` 與 `note` 除外），或帶自己的 `.css`。真的缺一種樣子，加在 `plugins.css` 給大家用。

## 測試

```sh
pnpm exec tsc --noEmit
pnpm exec vitest run --dir tests
pnpm feel flow agent
```

有沒有登記、預設關著、開關、兩種語言、誰用了誰，現成的測試會自動檢查每一個插件。自己的測試只要管它做的事：開一個真的 `Editor`（寫法看 `tests/tidy.test.ts`），叫 `afterImport`，看正文，再看 `undo` 之後有沒有回到原樣。
