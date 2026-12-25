import type { Mark } from "./marks";

export function MarkList({ marks }: { marks: readonly Mark[] }) {
  return (
    <dl className="mark-list">
      {marks.map((mark) => (
        <div key={mark.id}>
          <dt>
            <span className="mark-list__sign">{mark.sign}</span>
            {mark.name}
          </dt>
          <dd>{mark.how}</dd>
        </div>
      ))}
    </dl>
  );
}
