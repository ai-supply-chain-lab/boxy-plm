// Engineering-drawing title block shared by the part page and the change page.
// Styles live in src/redesign/titleblock.css.

/** A revision letter in a circle. Dashed when the revision is not released yet. */
export function RevBubble({ letter, pending = false, size = "lg" }) {
  if (!letter) return null;
  return (
    <span
      className={`rev-bub rev-bub-${size}${pending ? " is-pending" : ""}`}
      role="img"
      aria-label={`Revision ${letter}${pending ? ", pending" : ""}`}
    >
      <span aria-hidden="true">{letter}</span>
    </span>
  );
}

/**
 * cells: [{ key, label, children, kind?: "big" | "code" }]; the first cell is the wide one.
 * rev: content of the right-hand revision cell (usually a RevBubble).
 * bar: optional row of controls and actions inside the block.
 * children: a message attached under the block (lock bar, next step).
 */
export function TitleBlock({ label, cells, revLabel, rev, bar, children }) {
  return (
    <section className="tb-wrap" aria-label={label}>
      <div className="tb">
        {cells.map((c) => (
          <div key={c.key} className={`tb-cell${c.kind ? " tb-" + c.kind : ""}`}>
            <span className="tb-label">{c.label}</span>
            <div className="tb-value">{c.children}</div>
          </div>
        ))}
        <div className="tb-cell tb-rev">
          <span className="tb-label">{revLabel}</span>
          <div className="tb-rev-body">{rev}</div>
        </div>
      </div>
      {bar && <div className="tb-bar">{bar}</div>}
      {children && <div className="tb-attach">{children}</div>}
    </section>
  );
}
