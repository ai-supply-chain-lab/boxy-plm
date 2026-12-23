import { useStore } from "../lib/store.jsx";
import { directoryStatus } from "../lib/scim.js";

/** How the company directory keeps the People list up to date. Shown in shared hosting only. */
export function Directory() {
  const { s } = useStore();
  const d = directoryStatus(s, window.team.directory);
  const known = new Set(d.groups.map((g) => g.name.toLowerCase()));
  return (
    <section aria-labelledby="directory-title">
      <h3 id="directory-title">Company directory</h3>
      <p className="muted">
        Your company directory is the list of employees your IT team keeps for sign-in. When IT adds someone, changes
        their group or switches them off there, Boxy follows by itself. Being in a group decides a person's role.
      </p>
      <p>
        {d.lastChange ? (
          <>
            <b>{d.active} active</b> and {d.off} switched off. Last change received {new Date(d.lastChange).toLocaleString()}.
          </>
        ) : (
          <>
            <b>Nothing received yet.</b> IT connects it once, using the address <code>{location.origin}/scim/v2</code> and
            the token from your Boxy contact.
          </>
        )}
      </p>
      {d.problems.length > 0 && (
        <div className="note bad">
          <b>Ask IT to fix {d.problems.length === 1 ? "this" : "these"}:</b>
          <ul>
            {d.problems.map((p) => (
              <li key={p.name}>
                <b>{p.name}</b>: {p.problem}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Directory group</th>
              <th>Gives the role</th>
              <th>People</th>
            </tr>
          </thead>
          <tbody>
            {d.groups.map((g) => (
              <tr key={g.name}>
                <td>{g.name}</td>
                <td>{g.role || "No role. This group is ignored."}</td>
                <td>{g.people}</td>
              </tr>
            ))}
            {d.expected
              .filter((g) => !known.has(g.name.toLowerCase()))
              .map((g) => (
                <tr key={g.name} className="muted">
                  <td>{g.name}</td>
                  <td>{g.role}</td>
                  <td>Not received yet</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
