import { Icon } from "./ui.jsx";
import { stagesOf, stepLabel } from "../lib/workflows.js";
import "./builder.css";

/** The path a change takes, left to right. Locked boxes are controls no workflow can remove. */
export function FlowStrip({ s, steps, type = "ECO", approvals = [] }) {
  const eco = type === "ECO";
  return (
    <ol className="fs" aria-label="Approval path">
      <li className="fs-box fs-end"><b>Submit</b><small>Content locks</small></li>
      {stagesOf(steps).map((st) => (
        <li className="fs-box" key={st.n}>
          <b>{st.n}. {st.name}</b>
          <ul>
            {st.steps.map((x) => {
              const done = approvals.find((a) => a.role === x.role)?.decision;
              const who = stepLabel(s, approvals.find((a) => a.role === x.role) || x);
              return (
                <li key={x.role} className={done ? "fs-" + done.toLowerCase() : ""}>
                  {done && <Icon name={done === "Approved" ? "check" : "x"} />}
                  <span>{x.role}{who !== "Any " + x.role + " reviewer" && " · " + who}{done && <span className="sr"> {done}</span>}</span>
                </li>
              );
            })}
          </ul>
          {st.steps.length > 1 && <small>All must sign, in any order</small>}
        </li>
      ))}
      {eco && <li className="fs-box fs-lock"><b><Icon name="lock" /> Money sign-off</b><small>When stock, orders or buys are affected</small></li>}
      <li className={"fs-box " + (eco ? "fs-lock" : "fs-end")}><b>{eco && <Icon name="lock" />} {eco ? "Release checks" : "Engineering queue"}</b><small>{eco ? "Then an engineer releases" : "An engineer turns it into an ECO"}</small></li>
    </ol>
  );
}
