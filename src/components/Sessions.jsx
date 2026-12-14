import { useState } from "react";
import { Button } from "./kit/button";
import { useStore } from "../lib/store.jsx";
export function Sessions() {
  const { user, notify } = useStore();
  const [info, set] = useState(null);
  if (user.role !== "Admin" || !window.team || window.team.iap) return null;
  async function check(id) {
    try {
      const r = await fetch("/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await r.json();
      if (!r.ok || data.error)
        throw Error(data.error || "Session list unavailable");
      set(data);
      if (id) notify("Ended " + data.ended + " sessions.");
    } catch (e) {
      notify(e.message, "error");
    }
  }
  return (
    <section className="pane">
      <div className="reviewLine">
        <h2>Active sign-ins</h2>
        <Button variant="outline" onClick={() => check()}>
          Refresh sessions
        </Button>
      </div>
      {info && (
        <>
          <p>
            This server · {info.minutes} minute inactivity limit. Your current
            sign-in is preserved.
          </p>
          {info.people.map((x) => (
            <div key={x.id} className="reviewLine">
              <strong>{x.name}</strong>
              {x.count} active{" "}
              <Button
                size="sm"
                variant="outline"
                disabled={!x.other}
                onClick={() => check(x.id)}
              >
                End {x.other} other sessions
              </Button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
