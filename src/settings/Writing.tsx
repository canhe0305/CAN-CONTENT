import { useReducer } from "react";
import { say } from "../shared/language";
import { Pick, Setting } from "../shared/Setting";
import { SAVE_EVERY, saveEvery, setSaveEvery, setUndoSteps, UNDO_STEPS, undoSteps } from "../shared/writing";

/** 自動保存與撤回次數。沒有「不保存」：換文件、離開視窗和結束時一定會存 */
export function Writing() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  return (
    <>
      <Setting name={say.autosave}>
        <Pick name={say.autosave} value={String(saveEvery())} options={SAVE_EVERY.map((n) => [String(n), n ? say.everySeconds(n) : say.rightAway])} onChange={(n) => (setSaveEvery(n), again())} />
      </Setting>
      <Setting name={say.undoSteps}>
        <Pick name={say.undoSteps} value={String(undoSteps())} options={UNDO_STEPS.map((n) => [String(n), say.times(n)])} onChange={(n) => (setUndoSteps(n), again())} />
      </Setting>
    </>
  );
}
