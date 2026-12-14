import { useState } from "react";
import { Button } from "./kit/button";
import { useStore } from "../lib/store.jsx";
import { eligible, downloadFor } from "../lib/sharing.js";
import { roleOf } from "../lib/access.js";
export function SupplierFiles() {
  const { s, user, run } = useStore();
  const [id, pick] = useState("");
  if (!["Admin", "Supply Chain"].includes(roleOf(user))) return null;
  const requests = (s.records || []).filter(
    (r) =>
      r.type === "Request" &&
      r.supplier &&
      (r.state !== "Closed" || s.fileGrants?.[r.id]),
  );
  const r = requests.find((x) => x.id === id) || requests[0];
  const files = s.files.filter((f) => eligible(s, r, f));
  const current = r && downloadFor(s, r, r.supplier);
  const grant = s.fileGrants?.[r?.id];
  const update = (fields) =>
    run(
      "operation",
      { kind: "shareFile", id: r.id, fields },
      fields.revoke ? "File access revoked." : "File access updated.",
    );
  return (
    <section className="pane">
      <h2>Supplier file access</h2>
      <p className="muted">
        Share one released file with the assigned supplier. Closing the request
        ends access. {window.team ? "" : "Preview only in offline mode."}
      </p>
      {!r ? (
        <p>No supplier requests available.</p>
      ) : (
        <>
          <select
            aria-label="Supplier file request"
            value={r.id}
            onChange={(e) => pick(e.target.value)}
          >
            {requests.map((q) => (
              <option key={q.id} value={q.id}>
                {q.id} · {q.supplier} · {q.item} · {q.title}
                {s.fileGrants?.[q.id] ? " · Grant" : ""}
              </option>
            ))}
          </select>
          {grant && (
            <p>
              {current
                ? current.name +
                  " · expires " +
                  new Date(grant.until).toLocaleString()
                : "Access inactive"}{" "}
              <Button
                variant="outline"
                onClick={() => update({ revoke: true })}
              >
                Revoke
              </Button>
            </p>
          )}
          {files.length ? (
            <form
              key={r.id}
              className="toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                update({ file: d.get("file"), days: Number(d.get("days")) });
              }}
            >
              <select name="file" aria-label="Released file">
                {files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.ownerId} · {f.name} v{f.version || 1}
                  </option>
                ))}
              </select>
              <select aria-label="Access duration" name="days">
                {[1, 7, 30].map((d) => (
                  <option key={d} value={d}>
                    {d} day{d > 1 ? "s" : ""}
                  </option>
                ))}
              </select>
              <Button type="submit">
                {grant ? "Replace grant" : "Grant access"}
              </Button>
            </form>
          ) : (
            <p>
              No eligible files. Attach a file to the part before release.
              Restricted parts are excluded.
            </p>
          )}
        </>
      )}
    </section>
  );
}
