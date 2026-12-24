import { getCurrentWindow } from "@tauri-apps/api/window";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { Recover } from "./app/Recover";
import { Note } from "./daily/Pad";
import { Ball } from "./daily/Ball";
import { appearance, applyAppearance, type Look } from "./settings/Appearance";
import { applyDiffer } from "./settings/Differ";
import "./slides/slide.css";
import "./style.css";
import { listen } from "@tauri-apps/api/event";
import { api } from "./shared/api";
import { applyWidth } from "./shared/width";
import { language, speak, type Language } from "./shared/language";

const { label } = getCurrentWindow();
const ball = label === "ball";
applyDiffer();
applyAppearance();
applyWidth("page");
applyWidth("tree");
applyWidth("aside");
speak(language());
// 選單在 Rust 那邊；別的視窗換了語言，這裡也換
if (label === "main") {
  void api.language(language()).catch(() => {});
  void api.appearance(appearance()).catch(() => {});
}
void listen<Language>("language", ({ payload }) => speak(payload));
void listen<Look>("appearance", ({ payload }) => applyAppearance(payload));
document.documentElement.classList.toggle("round", ball || label === "note");
// macOS 的視窗按鈕疊在頁首左側，要讓出位置
document.documentElement.classList.toggle("mac", /Macintosh/.test(navigator.userAgent));
createRoot(document.getElementById("root")!).render(ball ? <Ball /> : label === "note" ? <Note /> : <Recover>{(again) => <App again={again} />}</Recover>);
