import { useStore } from "../lib/store.jsx";
import { syncSummary } from "../lib/syncHealth.js";
import { CheckCircle2, AlertTriangle, CircleDashed, XCircle } from "lucide-react";

const ICON = { ok: CheckCircle2, check: AlertTriangle, problem: XCircle, off: CircleDashed };
const HEAD = {
  ok: "Everything is in sync",
  check: "A few things need a look",
  problem: "Something did not reach the ERP",
};

/** One place to see whether the ERP and market feeds can be trusted right now. */
export function SyncHealth() {
  const { s, liveStatus } = useStore();
  const r = syncSummary(s, liveStatus);
  const Icon = ICON[r.overall];
  return (
    <section className={"synchealth " + r.overall} aria-label="Sync health">
      <div className="sh-head">
        <Icon size={20} aria-hidden="true" />
        <div>
          <b>{HEAD[r.overall]}</b>
          <span className="muted">
            {r.counts.total
              ? r.counts.ok + " of " + r.counts.total + " released changes match the ERP."
              : "No change order has been released yet."}
          </span>
        </div>
      </div>
      <ul className="sh-feeds">
        {r.feeds.map((f) => {
          const I = ICON[f.state === "ok" ? "ok" : f.state === "off" ? "off" : f.state === "stale" ? "check" : "problem"];
          return (
            <li key={f.source} className={f.state}>
              <I size={15} aria-hidden="true" />
              <span>
                <b>{f.label}</b> {f.text}
              </span>
            </li>
          );
        })}
      </ul>
      {r.attention.length > 0 && (
        <ul className="sh-items">
          {r.attention.map((x) => (
            <li key={x.id} className={x.state}>
              <a href={"#change-" + x.id}>{x.id}</a> <span>{x.title}</span>
              <small>
                {x.why}
                {x.action && <> <b>Next: {x.action}.</b></>}
                {x.retryInSeconds ? " You can send again in " + x.retryInSeconds + " s." : ""}
              </small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
