import { beforeEach, expect, test, vi } from "vitest";
import { weave } from "../src/shared/weave";

const disk = { text: "base", sha: "sha:base" };
vi.stubGlobal("window", globalThis);
vi.mock("../src/shared/api", () => ({
  api: {
    save: async (_r: string, _d: string, text: string, base: string | null) => {
      await Promise.resolve();
      if (text !== disk.text && base !== disk.sha) return { status: "conflict", ...disk };
      Object.assign(disk, { text, sha: `sha:${text}` });
      return { status: "saved", sha: disk.sha };
    },
  },
}));
const { Session } = await import("../src/shared/session");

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

test("when another window adds to the same document, both sides are kept", async () => {
  let text = "甲\n\n我寫的";
  const buf = { text: () => text, replace: (t: string) => void (text = t) };
  const wrote: [string, string | null][] = [];
  const s = new Session("/d", "main", { text: "甲", sha: "1" }, buf, () => {}, () => {}, {
    write: async (t, base) => (wrote.push([t, base]), { status: "saved", sha: "3" }) as never,
    merge: (base, theirs) => void (text = weave(base, text, theirs)),
  });
  s.edited();
  await s.sync(async () => ({ text: "甲\n\n別處寫的", sha: "2" }));
  expect(await s.flush()).toBe(true);
  expect(wrote.at(-1)).toEqual(["甲\n\n我寫的\n\n別處寫的", "2"]);
});

test("an outside edit that is still being read when everything is cleared goes with what was cleared", async () => {
  let file = { text: "# D\n\n甲乙", sha: "1" };
  let screen = file.text;
  const s = new Session("/r", "main", file, { text: () => screen, replace: (t) => void (screen = t) }, () => {}, () => {}, {
    write: async (text, base) => (base !== file.sha ? { status: "conflict", ...file } : ((file = { text, sha: `${file.sha}+` }), { status: "saved", sha: file.sha })) as never,
    merge: (base, theirs) => void (screen = weave(base, screen, theirs)),
  });
  file = { text: "# D\n\n甲新乙", sha: "2" };
  const reading = s.sync(async () => ({ ...file }));
  const old = screen;
  screen = "# D\n";
  const { was, failed } = await s.clear(old, async () => { const gone = file.text; file = { text: "# D\n", sha: "3" }; return { ...file, was: gone }; });
  await reading;
  expect(failed).toBeUndefined();
  expect(was).toContain("甲新乙");
  expect(screen).toBe("# D\n");
});
