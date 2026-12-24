// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("../src/shared/api", () => ({ api: { quit: async () => {} } }));
const { Recover } = await import("../src/app/Recover");

test("a broken screen comes back by itself once, then waits to be asked", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  let broken = false;
  const seen: boolean[] = [];
  const Screen = ({ again }: { again: boolean }) => {
    if (broken) throw new Error("壞了");
    seen.push(again);
    return <p>正文</p>;
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = () => act(async () => root.render(<Recover>{(again) => <Screen again={again} />}</Recover>));
  await draw();
  expect(seen).toEqual([false]);
  // 一直壞著：自己試一次，還是不行就停下來，不會一直重來
  broken = true;
  await draw();
  expect(host.querySelector("p")!.textContent).not.toBe("正文");
  broken = false;
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector("p")!.textContent).toBe("正文");
  expect(seen.at(-1)).toBe(true);
  await act(async () => root.unmount());
  quiet.mockRestore();
});
