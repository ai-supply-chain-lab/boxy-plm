import { useStore } from "../lib/store.jsx";
import { complianceGate } from "../lib/readiness.js";
import { ItemLink } from "./ui.jsx";
import { ShieldCheck, ShieldAlert } from "lucide-react";

const HOW = {
  Missing: ["has no declaration on file", "have no declaration on file"],
  Expired: ["declaration has expired", "declarations have expired"],
  "Review needed": ["declaration is waiting for review", "declarations are waiting for review"],
  "Non-compliant": ["supplier reports it does not comply", "suppliers report they do not comply"],
  Unknown: ["result is not stated", "results are not stated"],
};

/** Shows, before release, whether supplier declarations will block this change order. */
export function ComplianceGate({ c }) {
  const { s } = useStore();
  const g = complianceGate(s, c);
  if (!g.enforced) return null;
  const shown = g.parts.slice(0, 6);
  return (
    <section className={"card compgate " + (g.gaps.length ? "bad" : "ok")} aria-label="Compliance gate">
      <div className="compgate-head">
        {g.gaps.length ? <ShieldAlert size={20} aria-hidden="true" /> : <ShieldCheck size={20} aria-hidden="true" />}
        <div>
          <h2>Compliance gate</h2>
          <p className="muted">
            {g.gaps.length
              ? "Release will be refused: " +
                g.gaps.length +
                " supplier declaration" +
                (g.gaps.length === 1 ? "" : "s") +
                " for the parts in this change need attention (" +
                g.standards.join(" and ") +
                ")."
              : "Every part in this change has a current " + g.standards.join(" and ") + " declaration. Release is not held up by compliance."}
          </p>
        </div>
      </div>
      {g.gaps.length > 0 && (
        <>
          <ul className="compgate-counts">
            {Object.entries(g.counts).map(([k, n]) => (
              <li key={k}>
                <b>{n}</b> {HOW[k] ? (n === 1 ? HOW[k][0] : HOW[k][1]) : k}
              </li>
            ))}
          </ul>
          <ul className="compgate-parts">
            {shown.map(({ part, rows }) => (
              <li key={part}>
                <ItemLink id={part} />
                <span>
                  {rows.map((r) => r.standard + " · " + r.supplier + " · " + r.status).join("; ")}
                </span>
              </li>
            ))}
          </ul>
          {g.parts.length > shown.length && <p className="muted">And {g.parts.length - shown.length} more parts.</p>}
          <p>
            <b>What to do:</b> open <a href="#compliance">Compliance</a>, choose the assembly, and add or review the certificate for each row marked
            Missing, Expired or Review needed. A supplier that reports a part as non-compliant needs a different source or an exemption.
          </p>
        </>
      )}
    </section>
  );
}

/** How many gaps, for a badge next to the release gates button. */
export const gapCount = (s, c) => complianceGate(s, c).gaps.length;
