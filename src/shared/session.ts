import { weave } from "./weave";
import { api, type Content, type DocKind } from "./api";
import { onWriting, saveEvery } from "./writing";

export type SaveState = "saved" | "dirty" | "conflict" | "error";
const AUTOSAVE_MS = 300;
/** 一直寫不停手時，最多隔這麼久也存一次 */
const AT_MOST_MS = 2000;
const RETRY_MS = 3000;

/** 可被保存的內容：正文編輯器或投影清單 */
export interface Buffer {
  text(): string;
  replace(text: string): void;
}

/** 一份檔案的編輯會話：自動保存、外部重載與衝突，全部的狀態轉移都在這裡。 */
export class Session {
  state: SaveState = "saved";
  error = "";
  private base: string | null;
  /** base 那時的內容 */
  private baseText: string;
  private theirs: { text: string; sha: string | null } | null = null;
  private timer = 0;
  private since = 0;
  private running: Promise<void> | null = null;
  private off: () => void;
  /** 正在清掉的那一份；這時別處的改動屬於它，不屬於已經空了的畫面 */
  private wiping: { text: string } | null = null;

  constructor(
    readonly root: string,
    readonly doc: DocKind,
    disk: Content,
    private buffer: Buffer,
    private changed: () => void,
    /** 畫面上的內容即將被別處寫的版本取代 */
    private outside: () => void = () => {},
    /** Daily 有好幾個地方在寫：有 merge 就不問，把別處的改動併進來，兩邊都留下 */
    private how: { write?: (text: string, base: string | null) => ReturnType<typeof api.save>; merge?: (base: string, theirs: string) => void } = {},
  ) {
    this.base = disk.sha;
    this.baseText = disk.text ?? "";
    this.off = onWriting(() => this.since && this.state === "dirty" && this.later());
  }

  /** 一次一件，照先後排。沒有別的事就馬上開始 */
  private run(work: () => Promise<unknown>): Promise<void> {
    const mine: Promise<void> = (this.running ? this.running.then(work) : work()).then(() => {}).finally(() => {
      if (this.running === mine) this.running = null;
    });
    return (this.running = mine);
  }

  /** 和存檔排在同一列裡讀磁碟，讀到的一定不比手上的舊。已經有 sha 那一版就不必讀 */
  async sync(read: () => Promise<{ text: string; sha: string | null }>, sha?: string) {
    while (this.running) await this.running;
    if (sha !== undefined && sha === this.base) return;
    let failed: unknown;
    await this.run(() => read().then((d) => this.external(d.text, d.sha), (e) => (failed = e)));
    if (failed) throw failed;
  }

  /** 把 was 收好再清掉。畫面已經換成空的，這段時間寫的都留在新的那一份 */
  async clear(was: string, wipe: () => Promise<{ text: string; sha: string | null; was?: string | null }>) {
    clearTimeout(this.timer);
    const old = (this.wiping = { text: was });
    let failed: unknown;
    await this.run(async () => {
      try {
        while (old.text !== this.baseText) {
          const r = await this.how.write!(old.text, this.base);
          if (r.status !== "conflict") [this.base, this.baseText] = [r.sha, old.text];
          else {
            old.text = weave(this.baseText, old.text, r.text ?? "");
            [this.base, this.baseText] = [r.sha, r.text ?? ""];
          }
        }
        const d = await wipe();
        old.text = d.was ?? old.text;
        [this.base, this.baseText] = [d.sha, d.text];
        this.set("saved");
      } catch (e) {
        failed = e;
      } finally {
        this.wiping = null;
      }
    });
    // 沒清成時，old 可能已經併進別處寫的，要拿這一份放回去
    return { was: old.text, failed };
  }

  private set(state: SaveState, error = "") {
    this.state = state;
    this.error = error;
    this.changed();
  }

  edited() {
    if (this.state === "conflict") return this.changed(); // 不自動保存，但畫面要跟上輸入
    this.since ||= Date.now();
    this.set("dirty");
    this.later();
  }

  /** 排好下一次存檔。Daily 有好幾個地方在寫，一律一停筆就存 */
  private later() {
    clearTimeout(this.timer);
    const every = this.how.merge ? 0 : saveEvery() * 1000;
    const left = this.since + (every || AT_MOST_MS) - Date.now();
    this.timer = window.setTimeout(() => void this.flush(), Math.max(0, every ? left : Math.min(AUTOSAVE_MS, left)));
  }

  /** 把未落盤的內容寫入；回傳 true 代表磁碟已與編輯器一致。 */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.state === "dirty" || this.state === "error" || this.running) {
      if (this.running) {
        await this.running;
        continue;
      }
      await this.run(() => this.save());
      if ((this.state as SaveState) === "error") return false;
    }
    return this.state === "saved";
  }

  private async save() {
    const text = this.buffer.text();
    this.since = 0;
    try {
      const r = await (this.how.write?.(text, this.base) ?? api.save(this.root, this.doc, text, this.base));
      if (r.status === "conflict") return this.external(r.text, r.sha);
      this.base = r.sha;
      this.baseText = text;
      this.theirs = null;
      this.set(this.buffer.text() === text ? "saved" : "dirty");
    } catch (e) {
      this.set("error", String(e));
      if (this.how.merge) this.timer = window.setTimeout(() => void this.flush(), RETRY_MS);
    }
  }

  /** 磁碟上出現了別人寫的版本。沒有本地改動就直接採用，有則交給用戶決定。 */
  external(text: string | null, sha: string | null) {
    if (sha !== null && sha === this.base) {
      // 外部又改回我們所依據的版本，衝突自然消失
      if (this.state === "conflict") {
        this.theirs = null;
        this.set("dirty");
        void this.flush();
      }
      return;
    }
    if (this.how.merge && text !== null) {
      const was = this.baseText;
      [this.base, this.baseText] = [sha, text];
      if (this.wiping) return void (this.wiping.text = weave(was, this.wiping.text, text));
      const mine = this.state !== "saved";
      this.how.merge(was, text);
      // 併出來的和磁碟上不同，就要存回去，每個視窗才會一樣
      if (mine || this.buffer.text().trimEnd() !== text.trimEnd()) this.edited();
      return this.changed();
    }
    if (text === null) {
      // 檔案被刪：保留畫面內容，下次編輯時會重新建立
      this.base = null;
      if (this.state === "conflict") this.set("dirty");
      return;
    }
    if (this.state === "saved" || text === this.buffer.text()) {
      if (text !== this.buffer.text()) this.outside();
      this.adopt(text, sha);
    } else {
      clearTimeout(this.timer);
      this.theirs = { text, sha };
      this.set("conflict");
    }
  }

  adopt(text: string, sha: string | null) {
    clearTimeout(this.timer);
    this.base = sha;
    this.baseText = text;
    this.theirs = null;
    this.buffer.replace(text);
    this.set("saved");
  }

  takeTheirs() {
    if (!this.theirs) return;
    this.outside();
    this.adopt(this.theirs.text, this.theirs.sha);
  }

  keepMine() {
    if (!this.theirs) return;
    this.base = this.theirs.sha;
    this.theirs = null;
    this.set("dirty");
    void this.flush();
  }

  dispose() {
    this.off();
    clearTimeout(this.timer);
  }
}
