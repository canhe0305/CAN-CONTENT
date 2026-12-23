import { api, type Content, type DocKind } from "./api";

export type SaveState = "saved" | "dirty" | "conflict" | "error";
const AUTOSAVE_MS = 300;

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
  private theirs: { text: string; sha: string | null } | null = null;
  private timer = 0;
  private running: Promise<void> | null = null;

  constructor(
    readonly root: string,
    readonly doc: DocKind,
    disk: Content,
    private buffer: Buffer,
    private changed: () => void,
    /** 畫面上的內容即將被別處寫的版本取代 */
    private outside: () => void = () => {},
  ) {
    this.base = disk.sha;
  }

  private set(state: SaveState, error = "") {
    this.state = state;
    this.error = error;
    this.changed();
  }

  edited() {
    if (this.state === "conflict") return this.changed(); // 不自動保存，但畫面要跟上輸入
    this.set("dirty");
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush(), AUTOSAVE_MS);
  }

  /** 把未落盤的內容寫入；回傳 true 代表磁碟已與編輯器一致。 */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.state === "dirty" || this.state === "error" || this.running) {
      this.running ??= this.save().finally(() => (this.running = null));
      await this.running;
      if (this.state === "error") return false;
    }
    return this.state === "saved";
  }

  private async save() {
    const text = this.buffer.text();
    try {
      const r = await api.save(this.root, this.doc, text, this.base);
      if (r.status === "conflict") return this.external(r.text, r.sha);
      this.base = r.sha;
      this.theirs = null;
      this.set(this.buffer.text() === text ? "saved" : "dirty");
    } catch (e) {
      this.set("error", String(e));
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
    clearTimeout(this.timer);
  }
}
