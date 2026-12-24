// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, test } from "vitest";
import { Edge } from "../src/app/Edge";
import { titleOf } from "../src/shared/render";
import { applyWidth, widthOf } from "../src/shared/width";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => localStorage.clear());
const css = (name: string) => document.documentElement.style.getPropertyValue(name);
const box = (el: Element, left: number, width: number) => (el.getBoundingClientRect = () => ({ left, width, right: left + width, top: 0, bottom: 100, height: 100, x: left, y: 0, toJSON() {} }));

async function edge(which: "page" | "tree" | "aside", side: "left" | "right", home: [number, number], at: number) {
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(host).render(<><i /><Edge which={which} side={side} /><b /></>));
  const el = host.querySelector(".edge")!;
  box(host, ...home);
  box(el, at - 6, 12);
  box(host.querySelector("i")!, 0, 228);
  box(host.querySelector("b")!, 560, 640);
  const fire = (on: EventTarget, type: string, clientX: number) => on.dispatchEvent(new MouseEvent(type, { clientX, button: 0, bubbles: true, cancelable: true }));
  return { el, drag: (from: number, to: number) => (fire(el, "pointerdown", from), fire(window, "pointermove", to), fire(window, "pointerup", to)) };
}

test("dragging the page's edge moves both sides, and the far end means full", async () => {
  const { el, drag } = await edge("page", "right", [200, 1200], 1280);
  drag(1282, 1182);
  expect([widthOf("page"), css("--page")]).toEqual([760, "760px"]);
  drag(1282, 1400);
  expect([widthOf("page"), css("--page")]).toEqual([0, "100%"]);
  drag(1280, 805);
  expect(widthOf("page")).toBe(420);
  // 只是點一下不算
  drag(1280, 1281);
  expect(widthOf("page")).toBe(420);
  await act(async () => void el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(widthOf("page")).toBe(960);
});

test("the sidebar has a least and a most, and nonsense falls back", async () => {
  const { drag } = await edge("tree", "right", [0, 1200], 234);
  drag(234, 346);
  expect(widthOf("tree")).toBe(340);
  drag(234, 20);
  expect(widthOf("tree")).toBe(160);
  drag(234, 1100);
  expect(widthOf("tree")).toBe(540);
  localStorage.setItem("tree-width", "abc");
  applyWidth("tree");
  expect(css("--tree")).toBe("228px");
});

test("the page beside the text grows to the left, and leaves the text some room", async () => {
  const { drag } = await edge("aside", "left", [0, 1200], 554);
  drag(554, 454);
  expect([widthOf("aside"), css("--aside")]).toEqual([740, "740px"]);
  drag(554, 1100);
  expect(widthOf("aside")).toBe(340);
  drag(554, 20);
  expect(widthOf("aside")).toBe(780);
});

test("an Obsidian note's properties are not its name", () => {
  expect(titleOf("---\ndate: 2026-12-22\ntags: [a]\n---\n\n# 真的名字\n\n字")).toBe("真的名字");
  expect(titleOf("---\n---\n內文")).toBe("內文");
  expect(titleOf("---\n\n不是屬性，只是分隔線")).toBe("不是屬性，只是分隔線");
});
