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

// a word that holds a hyphen between word characters, such as "8-phase" or "320-00310"
const HYPHENATED = /(\S*\w-\w\S*)/;

/**
 * Title text that wraps at spaces only: hyphenated words are kept whole in a
 * nowrap span, so "8-phase" never splits into "8-" / "phase". The text itself
 * is unchanged, so screen readers and searches read the same words.
 */
export function Unbroken({ text }) {
  const parts = String(text ?? "").split(HYPHENATED);
  return parts.map((p, i) =>
    i % 2 ? (
      <span key={i} className="tb-nb">
        {p}
      </span>
    ) : (
      p
    ),
  );
}

/**
 * "RELEASED" stamp. `animate` plays the one-time stamp-down; otherwise it is static.
 * Decorative: the status is already stated in the block, so it is hidden from screen readers.
 */
export function ReleaseStamp({ date, animate = false }) {
  return (
    <span className={`tb-stamp${animate ? " is-new" : ""}`} aria-hidden="true">
      <span className="tb-stamp-word">Released</span>
      {date && <span className="tb-stamp-date">{date}</span>}
    </span>
  );
}

/**
 * cells: [{ key, label, children, kind?: "big" | "code" }]; the first cell is the wide one.
 * rev: content of the right-hand revision cell (usually a RevBubble).
 * bar: optional row of controls and actions inside the block.
 * stamp: optional stamp (ReleaseStamp) drawn over the block.
 * children: a message attached under the block (lock bar, next step).
 */
export function TitleBlock({ label, cells, revLabel, rev, bar, stamp, children }) {
  return (
    <section className={`tb-wrap${stamp ? " has-stamp" : ""}`} aria-label={label}>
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
      {(bar || stamp) && (
        <div className="tb-bar">
          {stamp}
          {bar}
        </div>
      )}
      {children && <div className="tb-attach">{children}</div>}
    </section>
  );
}
