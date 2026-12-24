// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";

const told: string[] = [];
vi.mock("../src/shared/api", () => ({ api: { appearance: async (to: string) => void told.push(to) } }));
const { Appearance, appearance, applyAppearance } = await import("../src/settings/Appearance");

test("light or dark stays as chosen, and the system decides only when asked to", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { dataset } = document.documentElement;
  expect(appearance()).toBe("auto");
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(host).render(<Appearance tools={null} close={() => {}} moveDaily={async () => {}} fail={() => {}} />));
  const pick = async (to: string) => {
    const box = host.querySelector("select")!;
    box.value = to;
    await act(async () => void box.dispatchEvent(new Event("change", { bubbles: true })));
  };
  await pick("dark");
  expect([dataset.look, appearance()]).toEqual(["dark", "dark"]);
  // 重新打開也一樣
  delete dataset.look;
  applyAppearance();
  expect(dataset.look).toBe("dark");
  await pick("light");
  expect(dataset.look).toBe("light");
  await pick("auto");
  expect(dataset.look).toBeUndefined();
  expect(told).toEqual(["dark", "light", "auto"]);
});
