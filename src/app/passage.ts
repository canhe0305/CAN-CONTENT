/** 進去與出來各多久（毫秒）；出來慢一點，看得出回到哪裡 */
const ENTER = 340;
const LEAVE = 400;
/** 兩份內容由上往下換過去花多久；交界處柔和的一小段有多高 */
const SWAP = 150;
const SOFT = 36;

type Box = { left: number; top: number; width: number; height: number };
export type Passage = {
  /** 目的地已經在畫面上了。path 是回首頁時要落在哪一張 */
  ready: (path?: string) => void;
  cancel: () => void;
};

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const between = (a: Box, b: Box, t: number): Box => ({ left: mix(a.left, b.left, t), top: mix(a.top, b.top, t), width: mix(a.width, b.width, t), height: mix(a.height, b.height, t) });
/** 起步不突然，很快就到最快，最後慢慢停住 */
export const ease = (t: number) => ((t) => 1 - (1 - t) ** 4 * (1 + 4 * t))(Math.max(0, Math.min(1, t)));
const boxOf = (e: Element) => e.getBoundingClientRect();
const put = (e: HTMLElement, b: Box) => Object.assign(e.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
const find = (home: Element, path: string) => home.querySelector<HTMLElement>(`.paper[data-path="${CSS.escape(path)}"] .sheet`);

/** 內容的一份靜止的樣子；x、y 是第一行字在裡面的位置，size 是內文的字級 */
type Layer = { el: HTMLElement; x: number; y: number; size: number };

/** 首頁那張紙上的內容 */
function thumb(sheet: HTMLElement, title: HTMLElement | null): Layer {
  const area = boxOf(sheet);
  const el = document.createElement("div");
  el.className = "sheet";
  el.lang = sheet.closest<HTMLElement>("[lang]")?.lang ?? "";
  Object.assign(el.style, { width: `${sheet.offsetWidth}px`, height: `${sheet.offsetHeight}px` });
  el.append(...[...sheet.childNodes].map((n) => n.cloneNode(true)));
  // 名字自己走，不跟著內文
  if (title) el.querySelector<HTMLElement>("h1")!.style.visibility = "hidden";
  const first = [...(sheet.querySelector(".prose")?.children ?? [])].find((e) => e !== title && e.textContent?.trim());
  return { el, x: 20, y: first ? boxOf(first).top - area.top : 20, size: 7.5 };
}

/** 正文現在看得到的樣子 */
function writing(editor: HTMLElement): Layer | null {
  const cm = editor.querySelector<HTMLElement>(".cm-editor");
  const scroller = cm?.querySelector<HTMLElement>(".cm-scroller");
  if (!cm || !scroller) return null;
  const area = boxOf(editor);
  const el = document.createElement("div");
  Object.assign(el.style, { width: `${area.width}px`, height: `${area.height}px` });
  const copy = cm.cloneNode(true) as HTMLElement;
  copy.querySelector(".cm-content")?.removeAttribute("contenteditable");
  el.append(copy);
  const first = [...cm.querySelectorAll(".cm-content > *")].find((e) => boxOf(e).height > 1 && boxOf(e).bottom > area.top + 4);
  const at = first && boxOf(first);
  const pad = first ? parseFloat(getComputedStyle(first).paddingLeft) || 0 : 0;
  return { el, x: at ? at.left + pad - area.left : 44, y: at ? at.top - area.top : 44, size: parseFloat(getComputedStyle(scroller).fontSize) || 15 };
}

/** 紙上的大標題只有一行、而且就是名字時，才自己走到頂欄去 */
function heading(sheet: HTMLElement | null): HTMLElement | null {
  const h = sheet?.querySelector<HTMLElement>(".prose > h1:first-child");
  return h && h.offsetHeight < parseFloat(getComputedStyle(h).fontSize) * 2 ? h : null;
}

/** 新文件還沒有自己的位置：最後一張的下一格 */
function vacant(home: HTMLElement): Box {
  const list = home.querySelector<HTMLElement>(".papers")!;
  const all = [...list.querySelectorAll(":scope > li:not(.blank) .sheet")];
  const area = boxOf(list);
  if (!all.length) return { left: area.left, top: area.top, width: 176, height: 229 };
  const [first, last] = [boxOf(all[0]), boxOf(all.at(-1)!)];
  const li = boxOf(all.at(-1)!.closest("li")!);
  const { columnGap, rowGap } = getComputedStyle(list);
  const next = { width: first.width, height: first.height, left: last.left + last.width + parseFloat(columnGap), top: last.top };
  if (next.left + next.width > area.left + area.width + 1) Object.assign(next, { left: first.left, top: li.bottom + parseFloat(rowGap) });
  return { ...next, top: Math.min(next.top, innerHeight - 30) };
}

let running: (() => void) | null = null;
const able = () => !document.hidden && innerWidth >= 640 && !!globalThis.matchMedia && !matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 一張實色的紙在 sheet（首頁上那張）與 desk（正在寫的那張）之間走。
 * 紙上有兩份內容：縮圖與正文。它們始終同字級、第一行在同一點，所以換過去時字就在原處，只是換行不同。
 */
function travel(entering: boolean, sheet: Box, desk: Box) {
  running?.();
  const stage = document.createElement("div");
  stage.className = "passage-stage";
  stage.inert = true;
  stage.ariaHidden = "true";
  const paper = document.createElement("div");
  paper.className = "passage-paper";
  stage.append(paper);
  document.body.append(stage);
  const s = {
    stage, sheet, desk,
    small: null as Layer | null,
    large: null as Layer | null,
    title: null as { el: HTMLElement; from: Box; to: Box } | null,
    /** 可以走了；可以落地了 */
    go: entering,
    done: false,
    clean: [] as (() => void)[],
    add(layer: Layer) {
      paper.append(layer.el);
      return layer;
    },
    name(text: string, from: Box, to: Box) {
      const el = document.createElement("div");
      el.className = "passage-title";
      el.textContent = text;
      stage.append(el);
      s.title = { el, from, to };
      document.documentElement.dataset.passage = "";
    },
    draw,
    end,
  };
  let [frame, start, last, swapped, hurry] = [0, 0, 0, 0, false];
  function draw(open: number) {
    const r = between(s.sheet, s.desk, open);
    put(paper, r);
    const round = mix(5, 12, open);
    paper.style.borderRadius = `${round}px ${round}px ${mix(5, 0, open)}px ${mix(5, 0, open)}px`;
    // 離開桌面時影子深一點，到了就沒有
    const lift = Math.min(1, 4 * open * (1 - open) + 0.35 * (1 - open));
    paper.style.boxShadow = `0 ${mix(2, 14, lift)}px ${mix(6, 40, lift)}px light-dark(rgb(0 0 0 / ${(0.2 * lift).toFixed(3)}), rgb(0 0 0 / ${(0.65 * lift).toFixed(3)}))`;
    const { small, large } = s;
    const [a, b] = [small ?? { x: 20, y: 20, size: 7.5 }, large ?? { x: Math.max(44, (s.desk.width - 640) / 2), y: 44, size: 15 }];
    const x = mix(s.sheet.left + a.x, s.desk.left + b.x, open) - r.left;
    const y = mix(s.sheet.top + a.y, s.desk.top + b.y, open) - r.top;
    const size = mix(a.size, b.size, open);
    // 線以上是要換成的，線以下是原來的：任何時候都只有一份字，不會疊在一起
    const line = swapped * (r.height + SOFT) - SOFT;
    for (const layer of [small, large]) {
      if (!layer) continue;
      const k = size / layer.size;
      layer.el.style.transform = `translate(${x - layer.x * k}px, ${y - layer.y * k}px) scale(${k})`;
      const at = (v: number) => `${((v - y) / k + layer.y).toFixed(1)}px`;
      const above = (layer === large) === entering;
      const whole = !small || !large || swapped === (above ? 1 : 0);
      const mask = whole ? "none" : `linear-gradient(${above ? "#000" : "transparent"} ${at(line)}, ${above ? "transparent" : "#000"} ${at(line + SOFT)})`;
      layer.el.style.maskImage = layer.el.style.webkitMaskImage = mask;
      layer.el.style.visibility = small && large && swapped === (above ? 0 : 1) ? "hidden" : "";
    }
    if (s.title) {
      const { el, from, to } = s.title;
      const k = mix(from.height / to.height, 1, open);
      // 一直待在紙上，紙快到頂欄時才離開它
      const above = mix(from.top + from.height / 2 - s.sheet.top, to.top + to.height / 2 - s.desk.top, open ** 6);
      el.style.transform = `translate(${mix(from.left, to.left, open)}px, ${r.top + above - 10}px) scale(${k})`;
    }
  }
  function tick(now: number) {
    const passed = last ? Math.min(34, now - last) : 16;
    last = now;
    if (s.go) start += passed;
    const e = ease(start / (entering ? ENTER : LEAVE));
    // 紙走得最快的時候換
    if (s.small && s.large && e > 0.08) swapped = Math.min(1, swapped + passed / SWAP);
    draw(entering ? e : 1 - e);
    const settled = !s.small || !s.large || swapped === 1;
    if (s.done && (hurry || (e >= 0.9995 && settled))) return end();
    frame = requestAnimationFrame(tick);
  }
  // 開始做別的事就不等了：畫面直接到位
  const rush = (e: Event) => {
    if (e instanceof KeyboardEvent && /^(Meta|Control|Shift|Alt)$/.test(e.key)) return;
    hurry = true;
    if (s.done) end();
  };
  const events = ["keydown", "beforeinput", "pointerdown", "wheel", "resize"] as const;
  for (const name of events) addEventListener(name, rush, { capture: true, passive: true });
  function end() {
    if (running !== end) return;
    running = null;
    cancelAnimationFrame(frame);
    for (const name of events) removeEventListener(name, rush, { capture: true });
    delete document.documentElement.dataset.passage;
    s.clean.forEach((f) => f());
    stage.remove();
  }
  running = end;
  frame = requestAnimationFrame(tick);
  return s;
}

/** 名字在頂欄裡的字，不含留白 */
function nameplate(): Box | null {
  const e = document.querySelector<HTMLElement>("header .project input");
  if (!e) return null;
  const [b, css] = [boxOf(e), getComputedStyle(e)];
  const pad = parseFloat(css.paddingLeft);
  return { left: b.left + pad, top: b.top, width: b.width - 2 * pad, height: parseFloat(css.fontSize) };
}
const textBox = (e: HTMLElement): Box => {
  const b = boxOf(e);
  const size = parseFloat(getComputedStyle(e).fontSize);
  return { left: b.left, top: b.top + (b.height - size) / 2, width: b.width, height: size };
};

/** 從首頁打開一份：在它自己的那張紙上起步 */
export function enter(path: string): Passage | null {
  const home = document.querySelector<HTMLElement>("main > .home");
  if (!home || !able()) return null;
  const [area, main] = [boxOf(home), boxOf(home.parentElement!)];
  const sheet = find(home, path);
  const title = heading(sheet);
  const from = sheet ? boxOf(sheet) : vacant(home);
  // 還沒有位置的，從那一格的中心長出來
  const start = sheet ? from : { left: from.left + from.width / 2, top: from.top + from.height / 2, width: 0, height: 0 };
  const s = travel(true, start, { left: main.left + 12, top: main.top, width: main.width - 24, height: main.height });
  // 首頁馬上會換成文件；其他紙留在原地，直到被蓋過去。看不到的只留位置
  const under = home.cloneNode(false) as HTMLElement;
  const list = home.querySelector(".papers")!;
  const papers = list.cloneNode(false) as HTMLElement;
  for (const li of list.children) {
    const b = boxOf(li);
    const copy = li.cloneNode(b.bottom > area.top && b.top < area.top + area.height) as HTMLElement;
    if (!copy.firstChild) copy.style.height = `${b.height}px`;
    papers.append(copy);
  }
  under.append(papers);
  put(under, area);
  s.stage.prepend(under);
  under.scrollTop = home.scrollTop;
  const same = find(under, path);
  if (same) same.style.visibility = "hidden";
  if (sheet) s.small = s.add(thumb(sheet, title));
  if (title) s.name(title.textContent!, textBox(title), { left: innerWidth / 2 - title.offsetWidth * 0.6, top: 14, width: 0, height: 13 });
  s.draw(0);
  return {
    // 等編輯器量好自己、畫出看得見的行
    ready: () =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const editor = document.querySelector<HTMLElement>("main > .editor");
          const layer = editor && editor.offsetWidth > 0 && writing(editor);
          if (!layer) return s.end();
          const top = editor.querySelector(".cm-scroller")!.scrollTop;
          s.desk = boxOf(editor);
          s.large = s.add(layer);
          layer.el.querySelector(".cm-scroller")!.scrollTop = top;
          const to = nameplate();
          if (s.title && to) s.title.to = to;
          s.done = true;
        }),
      ),
    cancel: s.end,
  };
}

/** 回首頁：正在寫的那張先原樣留著，等首頁排好再走回自己的位置 */
export function leave(): Passage | null {
  const editor = document.querySelector<HTMLElement>("main > .editor");
  if (!editor?.offsetWidth || !able()) return null;
  const top = editor.querySelector(".cm-scroller")?.scrollTop ?? 0;
  const layer = writing(editor);
  if (!layer) return null;
  const [desk, plate, name] = [boxOf(editor), nameplate(), document.querySelector<HTMLInputElement>("header .project input")?.value ?? ""];
  const s = travel(false, desk, desk);
  s.large = s.add(layer);
  layer.el.querySelector(".cm-scroller")!.scrollTop = top;
  s.draw(1);
  return {
    ready: (path = "") => {
      let tries = 0;
      const look = () => {
        const home = document.querySelector<HTMLElement>("main > .home[data-fresh]");
        if (!home) return void (++tries < 40 ? requestAnimationFrame(look) : s.end());
        const sheet = find(home, path);
        if (sheet) {
          const [area, li] = [boxOf(home), boxOf(sheet.closest("li")!)];
          const middle = (li.top + li.bottom) / 2;
          // 停在離開時的地方；大半看不見才捲
          if (middle < area.top) home.scrollTop += li.top - area.top - 28;
          else if (middle > area.bottom) home.scrollTop += li.top + li.height - area.top - area.height + 28;
          const title = heading(sheet);
          s.sheet = boxOf(sheet);
          s.small = s.add(thumb(sheet, title));
          if (title && plate && name === title.textContent) s.name(title.textContent!, textBox(title), plate);
          sheet.style.visibility = "hidden";
          s.clean.push(() => (sheet.style.visibility = ""));
        } else {
          // 沒寫字的新文件不留下：縮回空位裡
          const at = vacant(home);
          s.sheet = { left: at.left + at.width / 2, top: at.top + at.height / 2, width: 0, height: 0 };
        }
        s.go = s.done = true;
      };
      requestAnimationFrame(look);
    },
    cancel: s.end,
  };
}
