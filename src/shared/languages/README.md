# 加一種語言 / Add a language

1. Create `src/shared/languages/<code>.ts`, where `<code>` is the language tag (`ja`, `fr`, `zh-Hans`).
2. Copy the lines you want to translate from `LINES` in `../language.ts`. Each entry there is `[中文, English]`; write only your own language. A line that takes values stays a function with the same parameters.
3. Add it to `MORE` in `index.ts`. It then appears in Settings → Language.

```ts
import type { Translation } from ".";

export const ja: Translation = {
  name: "日本語",
  lines: {
    settings: "設定",
    words: (n) => `${n.toLocaleString()} 文字`,
  },
};
```

Anything not translated yet is shown in English, so a partial translation is fine. TypeScript reports a wrong name or a wrong parameter.

- Plug-ins keep their own words: pass yours as the second argument of `words()` in `src/plugins/<id>/words.ts`, for example `{ ja: { model: "モデル" } }`.
- The menu bar, error messages from the desktop side (`say(中文, English)` in Rust) and dates are English for every added language.
- Check with `pnpm exec tsc --noEmit && pnpm exec vitest run --dir tests`.
