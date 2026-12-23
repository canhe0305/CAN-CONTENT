import { invertedEffects } from "@codemirror/commands";
import { Annotation, StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { ink, paint, PLAIN, SIZE, spread, textRanges, toMarks, toSpans, type Look, type Mark, type Span, type Style } from "../shared/ink";

/** 內容來自磁碟，不是使用者打的 */
export const fromDisk = Annotation.define<boolean>();

type Inks = { spans: Span[]; kinds: Style["kinds"]; lost: Mark[]; deco: DecorationSet };
export const setInks = StateEffect.define<{ spans: Span[]; kinds: Style["kinds"]; lost?: Mark[] }>({
  map: (v, changes) => ({
    ...v,
    spans: v.spans.map((s) => ({ ...s, from: changes.mapPos(s.from, 1), to: changes.mapPos(s.to, 1) })).filter((s) => s.from < s.to),
  }),
});

const draw = (spans: Span[]) =>
  Decoration.set(
    spans.map((s) =>
      Decoration.mark({
        class: [s.color && "ink-color", s.size && "ink-size"].filter(Boolean).join(" "),
        attributes: { style: [s.color && `--ink:${s.color}`, s.size && `--ink-size:${s.size}`].filter(Boolean).join(";") },
      }).range(s.from, s.to),
    ),
    true,
  );

export const inks = StateField.define<Inks>({
  create: () => ({ spans: [], kinds: {}, lost: [], deco: Decoration.none }),
  update(value, tr) {
    let { spans, kinds, lost } = value;
    if (tr.docChanged && tr.annotation(fromDisk)) {
      const all = [...toMarks(tr.startState.doc.toString(), spans), ...lost];
      if (all.length) ({ spans, lost } = toSpans(tr.newDoc.toString(), all));
    } else if (tr.docChanged && spans.length) {
      spans = spans.flatMap((s) => {
        const [from, to] = [tr.changes.mapPos(s.from, 1), tr.changes.mapPos(s.to, 1)];
        if (from >= to) return [];
        // 在一段中間換行時各自成段，新的空行不沾上顏色
        const text = tr.newDoc.sliceString(from, to);
        if (!text.includes("\n")) return [{ ...s, from, to }];
        return textRanges(text, 0, text.length).map(([a, b]) => ({ ...s, from: from + a, to: from + b }));
      });
    }
    for (const e of tr.effects) if (e.is(setInks)) ({ spans, kinds, lost = lost } = e.value);
    if (spans === value.spans && kinds === value.kinds && lost === value.lost) return value;
    return { spans, kinds, lost, deco: draw(spans) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.editorAttributes.from(f, ({ kinds }) => ({
      style: Object.entries(kinds)
        .flatMap(([k, l]) => [l.color && `--c-${k}:${l.color}`, l.size && `--s-${k}:${l.size}`])
        .filter(Boolean)
        .join(";"),
    })),
    // 顏色和文字一起撤銷
    invertedEffects.of((tr) => {
      const { spans, kinds } = tr.startState.field(f);
      return tr.effects.some((e) => e.is(setInks)) || (tr.docChanged && spans.length) ? [setInks.of({ spans, kinds })] : [];
    }),
  ],
});

export const styleOf = (state: EditorState): Style => {
  const { spans, kinds, lost } = state.field(inks);
  return { kinds, marks: [...toMarks(state.doc.toString(), spans), ...lost] };
};

/** 某段原文的 HTML，帶上顏色；表格在畫面上是整塊替換的，要自己畫 */
export function inkedHtml(state: EditorState, from: number, to: number, render: (md: string) => string): string {
  const spans = state
    .field(inks)
    .spans.filter((s) => s.from >= from && s.to <= to)
    .map((s) => ({ ...s, from: s.from - from, to: s.to - from }));
  return paint(render(ink(state.sliceDoc(from, to), spans)), spans);
}

export { PLAIN, SIZE, spread, textRanges, toSpans, type Look, type Span, type Style };
