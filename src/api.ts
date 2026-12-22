import { invoke } from "@tauri-apps/api/core";

export type Snapshot = {
  root: string;
  name: string;
  main: string | null;
  main_sha: string | null;
  slides: unknown;
  slides_error: string | null;
};
export type SaveResult =
  | { status: "saved"; sha: string }
  | { status: "conflict"; text: string; sha: string };
export type External =
  | { kind: "main"; text: string | null; sha: string | null }
  | { kind: "main_unreadable"; error: string }
  | { kind: "slides"; value: unknown }
  | { kind: "slides_invalid"; error: string }
  | { kind: "assets"; names: string[] };
export type Stats = { words: number; minutes: number };
export type HistoryItem = {
  id: string;
  timestamp: string;
  label: string;
  trigger: string;
  main_changed: boolean;
  slides_changed: boolean;
  restorable: boolean;
};
export type DiffLine = { tag: "+" | "-" | " " | "@"; text: string };
export type HistoryDiff = { main: DiffLine[]; slides: DiffLine[] };

export const api = {
  initialPath: () => invoke<string | null>("initial_path"),
  open: (path: string) => invoke<Snapshot>("open_project", { path }),
  saveMain: (root: string, text: string, base: string | null) =>
    invoke<SaveResult>("save_main", { root, text, base }),
  analyze: (text: string) => invoke<{ stats: Stats }>("analyze", { text }),
  snapshot: (label: string) => invoke<boolean>("snapshot", { label }),
  history: () => invoke<HistoryItem[]>("history"),
  historyDiff: (id: string) => invoke<HistoryDiff>("history_diff", { id }),
  rollback: (id: string, mainOnly: boolean) => invoke<Snapshot>("rollback", { id, mainOnly }),
};
