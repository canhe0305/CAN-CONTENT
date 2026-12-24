import { useEffect, useState } from "react";
import { api } from "../../shared/api";
import { Pick, Setting } from "../../shared/Setting";
import { isOn } from "../plugin";
import { ENGINES, kept, type Engine } from "./address";
import { say } from "./words";

export function Options() {
  const [engine, setEngine] = useState(kept.read().engine);
  /** 按第二下才清 */
  const [step, setStep] = useState<"" | "sure" | "busy" | "done">("");
  const [wrong, setWrong] = useState("");
  // 插件關掉，這一段就收起來：網頁也真的關掉，不在背後佔著
  useEffect(() => () => void (isOn("browser") || api.webClose().catch(() => {})), []);
  const forget = async () => {
    if (step !== "sure") return setStep("sure");
    setStep("busy");
    setWrong("");
    try {
      await api.webForget();
      kept.write({ url: "" });
      setStep("done");
    } catch (e) {
      setWrong(String(e));
      setStep("");
    }
  };
  return (
    <>
      <Setting name={say.engine}>
        <Pick name={say.engine} value={engine} options={Object.entries(ENGINES).map(([k, [name]]) => [k, name])} onChange={(k) => (kept.write({ engine: k as Engine }), setEngine(k as Engine))} />
      </Setting>
      <button className="outlined" disabled={step === "busy"} onClick={() => void forget()} onBlur={() => step === "sure" && setStep("")}>
        {step === "sure" ? say.sure : step === "done" ? say.forgot : say.forget}
      </button>
      {wrong && <p role="alert">{wrong}</p>}
    </>
  );
}
