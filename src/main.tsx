import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyDiffer } from "./Settings";
import "./slide.css";
import "./style.css";

applyDiffer();
createRoot(document.getElementById("root")!).render(<App />);
