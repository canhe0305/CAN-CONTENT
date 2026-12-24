import type { RefObject } from "react";
import type { Editor } from "../editor/editor";
import type { Session } from "../shared/session";
import type { DeckStore } from "../slides/deck";

export type Project = { root: string; name: string; isNote?: boolean; main: Session; slides: Session };

/** 桌上攤開的東西：編輯器、投影片，和開著的是哪一份。各個 use… 都拿同一份 */
export type Desk = {
  editor: RefObject<Editor | null>;
  store: RefObject<DeckStore | null>;
  project: RefObject<Project | null>;
};

export type Fail = (e: unknown) => void;
export type Notify = (text: string, undo?: () => void, lasting?: boolean) => void;
