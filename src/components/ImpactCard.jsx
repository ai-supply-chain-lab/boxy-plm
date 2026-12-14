import { useStore } from "../lib/store.jsx";
import { ecrImpact, escalations } from "../lib/impact.js";
import { money } from "../lib/rules.js";
import { ItemLink, Term } from "./ui.jsx";

const WORDS = {
  high: "High impact. Many products or a lot of stock depend on these parts.",
  medium: "Some impact. At least one product or some stock uses these parts.",
  low: "Low impact. Nothing on the build plan or in stock depends on them today.",
};

/** For a change request: what the affected parts touch, before anyone writes the change order. */
export function ImpactCard({ c }) {
  const { s } = useStore();
  const r = ecrImpact(s, c);
  return (
    <section className={"card impact " + r.level} aria-label="Likely impact">
      <div className="impact-head">
        <h2>Likely impact</h2>
        <span className={"impact-badge " + r.level}>{r.level}</span>
      </div>
      <p className="muted">{WORDS[r.level]}</p>
      <ul className="impact-facts">
        <li>
          <b>{r.products.length}</b> product{r.products.length === 1 ? "" : "s"} use these parts
        </li>
        <li>
          <b>{r.units.toLocaleString()}</b> unit{r.units === 1 ? "" : "s"} still to build
        </li>
        <li>
          <b>{money(r.onHandValue)}</b> <Term k="On hand">on hand</Term>
        </li>
        <li>
          <b>{money(r.onOrderValue)}</b> <Term k="On order">on order</Term>
        </li>
      </ul>
      <ul className="impact-rows">
        {r.rows.map((x) => (
          <li key={x.id}>
            <ItemLink id={x.id} /> <span>{x.description}</span>
            <small>
              Used in {x.parents} assembl{x.parents === 1 ? "y" : "ies"}
              {x.short > 0 ? " · short " + x.short.toLocaleString() : ""}
              {x.flags.length ? " · " + x.flags.join(", ") : ""}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A late approval, who is being waited on, and who has been told. */
export function EscalationNote({ id }) {
  const { s } = useStore();
  const e = escalations(s).find((x) => x.id === id);
  if (!e) return null;
  return (
    <div className={"note " + (e.level === "escalate" ? "bad" : "quiet")} role="status">
      <b>{e.level === "escalate" ? "Escalated." : "Reminder sent."}</b> {e.text}
    </div>
  );
}
