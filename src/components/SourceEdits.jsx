// Approved manufacturer changes that wait on an ECO.
import { Button } from "./kit/button";
import { ItemLink, Term } from "./ui.jsx";
import { useStore } from "../lib/store.jsx";
import { canEdit } from "../lib/rules.js";

export function SourceEdits({ c, itemId }) {
  const { s, user, run } = useStore();
  const rows = (c?.sourceEdits || []).filter((e) => !itemId || e.itemId === itemId);
  if (!rows.length) return null;
  const mfr = (id) => s.manufacturers.find((m) => m.id === id)?.name || "Unknown manufacturer";
  return (
    <div className="review-note">
      <b>
        {c.status === "Released" ? "Approved source changes" : "Proposed source changes"} in {c.id}
      </b>
      <p className="muted">
        {c.status === "Released" ? (
          "These took effect when the ECO was released."
        ) : (
          <>
            The <Term k="AML">AML</Term> changes when this ECO is released. Until then purchasing
            uses the current list.
          </>
        )}
      </p>
      {rows.map((e) => (
        <div key={e.id} className="review-row">
          <div>
            <b>{e.op === "add" ? "Add" : "Remove"}</b> {mfr(e.mfrId)}{" "}
            <span className="mono">{e.mpn}</span> {e.preference && `· ${e.preference}`}
            <div className="muted">
              <ItemLink id={e.itemId} /> · {e.by}
            </div>
          </div>
          {c.status === "Draft" && canEdit(user) && (
            <Button
              variant="outline"
              size="sm"
              className="ghost small"
              onClick={() => run("dropSourceEdit", { changeId: c.id, editId: e.id }, "Source change withdrawn.")}
            >
              Withdraw
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
