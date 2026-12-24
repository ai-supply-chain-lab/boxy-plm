import { ItemLink, Select, Term } from "./ui.jsx";
import { useStore } from "../lib/store.jsx";
import { currentRev } from "../lib/rules.js";
import { faultyQuestions, stillUsing } from "../lib/faulty.js";

const YES = "Yes, scrap the spares too";
const NO = "No, keep the spares";
const units = (n, word) => `${n.toLocaleString("en-US")} ${word}`;

/** On a change order that scraps old stock: is each part faulty? A yes scraps its service reserve as well. */
export function FaultyParts({ c, edit, save }) {
  const { s } = useStore();
  if (c.status === "Cancelled") return null;
  const rows = faultyQuestions(s, c);
  if (!rows.length) return null;
  return (
    <div className="review-note" id="eco-faulty">
      <b>Is this <Term k="Faulty part">part faulty</Term>?</b>
      <p className="muted">
        This change scraps old stock. Good spares stay in the service reserve to repair units in the field. Faulty ones should not.
      </p>
      <ul className="faulty-list">
        {rows.map((x) => {
          const others = x.answer ? stillUsing(s, c, x.id) : [];
          return (
          <li key={x.id}>
            <span>
              <ItemLink id={x.id} /> {currentRev(s, x.id)?.description}
              <small className="muted">
                {units(x.onHand, "on hand")}, {x.service ? units(x.service, "of them kept for service") : "no service reserve"}
              </small>
            </span>
            {edit ? (
              <Select
                label={`Is ${x.id} faulty?`}
                value={x.answer === null ? "" : x.answer ? "yes" : "no"}
                onChange={(v) => save({ faulty: { [x.id]: v === "" ? null : v === "yes" } })}
                options={[{ value: "", label: "Not answered" }, { value: "no", label: NO }, { value: "yes", label: YES }]}
              />
            ) : (
              <span className="ro">{x.answer === null ? "Not answered, so the spares are kept" : x.answer ? YES : NO}</span>
            )}
            {others.length > 0 && (
              <p className="note bad" role="status">
                {others.join(", ")} still {others.length === 1 ? "uses" : "use"} {x.id} and {others.length === 1 ? "is" : "are"} not on this change. All stock is scrapped, so planning buys new units for {others.length === 1 ? "it" : "them"}. Add {others.length === 1 ? "it" : "them"} here if the fault affects {others.length === 1 ? "it" : "them"} too.
              </p>
            )}
          </li>
          );
        })}
      </ul>
    </div>
  );
}
