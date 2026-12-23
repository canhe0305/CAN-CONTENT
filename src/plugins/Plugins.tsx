import { useState } from "react";
import { say } from "../shared/language";
import { PLUGINS } from ".";
import { isOn, turn, type Plugin } from "./plugin";

/** 設置裡的插件：每個一行開關，打開後才有它自己的選項 */
export function Plugins() {
  return (
    <div className="plugins" role="group" aria-label={say.plugins}>
      <h4>{say.plugins}</h4>
      {PLUGINS.map((p) => (
        <Row key={p.id} {...p} />
      ))}
    </div>
  );
}

function Row({ id, name, Options }: Plugin) {
  const [on, setOn] = useState(() => isOn(id));
  return (
    <>
      <button className="plugin" role="switch" aria-checked={on} onClick={() => (turn(id, !on), setOn(!on))}>
        <span>{name()}</span>
        <i />
      </button>
      {on && Options && <Options />}
    </>
  );
}
