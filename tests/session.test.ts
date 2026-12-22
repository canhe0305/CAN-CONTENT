import { beforeEach, expect, test, vi } from "vitest";

const disk = { text: "base", sha: "sha:base" };
vi.stubGlobal("window", globalThis);
vi.mock("../src/api", () => ({
  api: {
    save: async (_r: string, _d: string, text: string, base: string | null) => {
      await Promise.resolve();
      if (text !== disk.text && base !== disk.sha) return { status: "conflict", ...disk };
      Object.assign(disk, { text, sha: `sha:${text}` });
      return { status: "saved", sha: disk.sha };
    },
  },
}));
const { Session } = await import("../src/session");

function open() {
  const buf = { value: "base", text: () => buf.value, replace: (t: string) => void (buf.value = t) };
  const s = new Session("/r", "main", { text: "base", sha: "sha:base" }, buf, () => {});
  const type = (t: string) => ((buf.value = t), s.edited());
  const outside = (t: string) => Object.assign(disk, { text: t, sha: `sha:${t}` });
  return { s, buf, type, outside };
}
beforeEach(() => void Object.assign(disk, { text: "base", sha: "sha:base" }));

test("clean editor adopts external change", () => {
  const { s, buf } = open();
  s.external("ext", "sha:ext");
  expect([buf.value, s.state]).toEqual(["ext", "saved"]);
});

test("concurrent edits conflict, then keep mine", async () => {
  const { s, type, outside } = open();
  type("mine");
  outside("ext");
  expect(await s.flush()).toBe(false);
  expect([s.state, disk.text]).toEqual(["conflict", "ext"]);
  type("mine 2");
  expect(await s.flush()).toBe(false);
  s.keepMine();
  expect(await s.flush()).toBe(true);
  expect(disk.text).toBe("mine 2");
});

test("concurrent edits conflict, then take theirs", async () => {
  const { s, buf, type, outside } = open();
  type("mine");
  outside("ext");
  s.external("ext", "sha:ext");
  expect(s.state).toBe("conflict");
  s.takeTheirs();
  expect([buf.value, s.state, disk.text]).toEqual(["ext", "saved", "ext"]);
});

test("conflict clears itself when the outside change is reverted", async () => {
  const { s, type, outside } = open();
  type("mine");
  outside("ext");
  s.external("ext", "sha:ext");
  outside("base");
  s.external("base", "sha:base");
  expect(await s.flush()).toBe(true);
  expect(disk.text).toBe("mine");
});

test("typing during a save is not lost", async () => {
  const { s, type } = open();
  type("a");
  const f = s.flush();
  type("ab");
  expect(await f).toBe(true);
  expect(disk.text).toBe("ab");
});
