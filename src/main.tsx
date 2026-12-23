import { getCurrentWindow } from "@tauri-apps/api/window";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Ball } from "./Ball";
import { applyDiffer } from "./Settings";
import "./slide.css";
import "./style.css";

const ball = getCurrentWindow().label === "ball";
applyDiffer();
document.documentElement.classList.toggle("round", ball);
// macOS 的視窗按鈕疊在頁首左側，要讓出位置
document.documentElement.classList.toggle("mac", /Macintosh/.test(navigator.userAgent));
createRoot(document.getElementById("root")!).render(ball ? <Ball /> : <App />);
