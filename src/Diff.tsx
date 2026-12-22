import type { DiffLine } from "./api";

const CLASS = { "+": "add", "-": "del", "@": "sep", " ": "" };

export function Diff({ name, lines }: { name: string; lines: DiffLine[] }) {
  if (!lines.length) return null;
  return (
    <figure className="diff">
      <figcaption>{name}</figcaption>
      <pre>
        {lines.map((l, i) => (
          <div key={i} className={CLASS[l.tag]}>
            {l.tag === "@" ? "⋯" : `${l.tag} ${l.text}`}
          </div>
        ))}
      </pre>
    </figure>
  );
}
