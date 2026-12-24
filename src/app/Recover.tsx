import { listen } from "@tauri-apps/api/event";
import { Component, Fragment, useEffect, type ReactNode } from "react";
import { api } from "../shared/api";
import { say } from "../shared/language";

/** 上一個畫面收掉時還在存的東西；下一個畫面等它存完才讀檔 */
export const leaving = { saved: Promise.resolve() as Promise<unknown> };

/** 重新打開後這麼快又出錯，就停下來等使用者按，不一直重來 */
const SOON_MS = 5000;

type Props = { children: (again: boolean) => ReactNode };

/** 畫面出錯時 React 會把整個畫面拿掉，連關閉視窗、結束的處理都不見。這裡把它重新打開 */
export class Recover extends Component<Props, { failed: boolean; round: number }> {
  state = { failed: false, round: 0 };
  private last = -Infinity;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(e: unknown) {
    console.error(e);
    const soon = performance.now() - this.last < SOON_MS;
    this.last = performance.now();
    if (!soon) this.reopen();
  }

  private reopen = () => this.setState((s) => ({ failed: false, round: s.round + 1 }));

  render() {
    const { failed, round } = this.state;
    return failed ? <Stopped reopen={this.reopen} /> : <Fragment key={round}>{this.props.children(round > 0)}</Fragment>;
  }
}

function Stopped({ reopen }: { reopen: () => void }) {
  useEffect(() => {
    const off = listen("quit", () => void leaving.saved.then(api.quit));
    return () => void off.then((f) => f());
  }, []);
  return (
    <div className="app">
      <main>
        <div className="workspace-empty">
          <p>{say.stopped}</p>
          <div>
            <button className="primary" onClick={reopen}>{say.reopen}</button>
          </div>
        </div>
      </main>
    </div>
  );
}
