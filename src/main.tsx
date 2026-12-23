import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyDiffer } from "./Settings";
import "./slide.css";
import "./style.css";

applyDiffer();
// macOS 的視窗按鈕疊在頁首左側，要讓出位置
document.documentElement.classList.toggle("mac", /Macintosh/.test(navigator.userAgent));
createRoot(document.getElementById("root")!).render(<App />);
