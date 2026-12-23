import "./release-summary.css";
import { CheckCircle2, CircleDashed } from "lucide-react";

function Steps({ steps, label }) {
  return (
    <ol className="rs-steps" aria-label={label}>
      {steps.map((x, i) => (
        <li key={i}>
          {x.done ? <CheckCircle2 size={16} aria-hidden="true" /> : <CircleDashed size={16} aria-hidden="true" />}
          <span>{x.text}{x.done && <span className="muted"> (done)</span>}</span>
        </li>
      ))}
    </ol>
  );
}

/** What a released change order does to each part, and the steps the ERP reported back. */
export function ReleaseSummary({ p, receipt }) {
  return (
    <>
      <ul className="rs-summary" aria-label={"What " + p.order + " changes"}>
        {p.items.filter((i) => !i.missing).map((i) => (
          <li key={i.id}>
            <a className="pn" href={"#item-" + i.id}>{i.id}</a>{" "}
            {i.previousRev ? `revision ${i.previousRev} is replaced by ${i.rev}` : `revision ${i.rev}`}
            {i.removed?.length > 0 && <>. Removed: {i.removed.map((l) => l.part).join(", ")}</>}
          </li>
        ))}
      </ul>
      {receipt?.steps?.length > 0 && (
        <details>
          <summary>Steps done in the ERP ({receipt.steps.length})</summary>
          <Steps steps={receipt.steps.map((text) => ({ text, done: true }))} label={"Steps done for " + p.order} />
        </details>
      )}
    </>
  );
}
