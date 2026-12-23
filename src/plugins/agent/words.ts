import { many, words } from "../../shared/language";

export const say = words({
  name: ["Agent：匯入時整理段落", "Agent: tidy paragraphs on import"],
  apiKey: ["API 金鑰", "API key"],
  model: ["模型", "Model"],
  forgetKey: ["移除金鑰", "Remove key"],
  noModels: ["還沒有模型", "No models yet"],
  goesTo: [(name: string) => `匯入的文字會傳給 ${name}`, (name: string) => `Imported text is sent to ${name}`],
  staysHere: ["文字不離開這台電腦", "Text stays on this computer"],
  tidied: [(n: number) => `已整理 ${n} 處`, (n: number) => `Tidied ${many(n, "place")}`],
  tidyFailed: [(why: string) => `沒有整理完：${why}`, (why: string) => `Couldn’t finish tidying: ${why}`],
});
