import { useMemo } from "react";
import { Button } from "./kit/button";
import { Input } from "./kit/input";
import { DataTable } from "./DataTable.jsx";
import { EditText, ItemLink, Select, Term, go } from "./ui.jsx";
import { useStore } from "../lib/store.jsx";
import { canEdit, DISPOSITIONS, money, shortDate } from "../lib/rules.js";
import { dispositionAt, mainPlant, multiPlant, plantName, siteProblems } from "../lib/plants.js";
import { assessSites } from "../lib/plantplan.js";
import { mbomFollowUps } from "../lib/mbom.js";

/** On a change order: when each plant switches, what it costs there, and what happens to its leftover stock. */
export function PlantCutover({ c }) {
  const { s, user, run } = useStore();
  const show = multiPlant(s) && c.type === "ECO" && c.status !== "Cancelled";
  const a = useMemo(() => (show ? assessSites(s, c.id) : null), [s, c.id, show]);
  if (!show) return null;
  const done = c.status === "Released";
  const planner = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const edit = c.status === "Draft" && (planner || canEdit(user));
  const problems = siteProblems(s, c);
  const follow = mbomFollowUps(s, c);
  const site = (p) => c.sites?.find((x) => x.plant === p.plant);
  const terms = (p, patch) =>
    run("operation", { kind: "plantTerms", id: c.id, fields: { plant: p.plant, date: site(p)?.date || "", fromLot: site(p)?.fromLot || "", ...patch } }, plantName(s, p.plant) + " updated. Any financial sign-off must be signed again.");
  const dispose = (x, patch) =>
    run("operation", { kind: "plantDisposition", id: c.id, fields: { item: x.id, plant: x.plant, action: x.action, unitCost: dispositionAt(c, x.id, x.plant).unitCost || 0, ...patch } }, "Disposition saved.");
  const stock = a.lines.filter((x) => x.stranded > 0 || c.dispositions?.some((d) => d.item === x.id && d.plant === x.plant));
  const hideMoney = s.hidden?.costs === "none";
  const cash = (id, header, get) => ({ id, header, size: 120, meta: { num: true }, accessorFn: get, cell: ({ getValue }) => (hideMoney ? "Hidden" : money(getValue())) });
  const phased = new Set(a.plants.map((p) => p.cutover.date)).size > 1;
  return (
    <section className="card" id="eco-plants" tabIndex={-1}>
      <h2>Plants <span className="h-sub">{phased ? "each plant switches on its own date" : "all plants switch on the same date"}</span></h2>
      <p><a href={"#cutover/" + c.id}>See both plants on one timeline</a></p>
      <p className="muted">
        A plant without its own date follows the ECO <Term k="Effective date">effective date</Term>. Use a <Term k="Lot number">lot</Term>{" "}
        to switch at a planned lot instead of a day. Each plant's figures use its own stock and builds.
      </p>
      {problems.length > 0 && <div className="note bad" role="status"><b>Release will be refused:</b><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      <DataTable
        inline
        label="Start by plant"
        data={a.plants}
        getRowId={(p) => p.plant}
        columns={[
          { id: "p", header: "Plant", size: 130, accessorFn: (p) => plantName(s, p.plant), cell: ({ row: { original: p } }) => <a href={"#plants/" + p.plant}>{plantName(s, p.plant)}</a> },
          { id: "d", header: "Own start date", size: 165, accessorFn: (p) => site(p)?.date || "", cell: ({ row: { original: p } }) => edit ? <Input type="date" aria-label={"Start date at " + plantName(s, p.plant)} value={site(p)?.date || ""} onChange={(e) => terms(p, { date: e.target.value })} /> : shortDate(site(p)?.date) || "Same as ECO" },
          { id: "l", header: "From lot", size: 90, accessorFn: (p) => site(p)?.fromLot || 0, cell: ({ row: { original: p } }) => <EditText type="number" disabled={!edit} ariaLabel={"First lot at " + plantName(s, p.plant)} value={site(p)?.fromLot ?? ""} onSave={(v) => terms(p, { fromLot: v })} /> },
          { id: "s", header: "Switches on", size: 170, accessorFn: (p) => p.cutover.date, cell: ({ row: { original: p } }) => <>{shortDate(p.cutover.date) || "No date"} <small className="muted">{p.cutover.basis}</small></> },
          { id: "h", header: "New parts needed", size: 150, accessorFn: (p) => p.replacements.map((x) => x.neededOn).sort()[0] || "", cell: ({ row: { original: p }, getValue }) => getValue() ? <>{shortDate(getValue())}{p.replacements.some((x) => x.late) && <small className="flag error"> Too late to order</small>}</> : "None" },
          cash("e", "Exposure", (p) => p.totals.exposure),
          cash("n", "New buys", (p) => p.totals.newBuys),
          cash("v", "Buys avoided", (p) => p.totals.avoided),
        ]}
      />
      {a.plants.filter((p) => p.cutover.warning).map((p) => <p className="note" key={p.plant}>{p.cutover.warning}</p>)}
      <h3>Leftover stock <span className="h-sub">what happens to it, per part and plant</span></h3>
      {done && <p className="muted">These figures are recalculated from today's stock and build plan. The signed amounts are under Financial impact.</p>}
      {stock.length ? (
        <DataTable
          inline
          label="Leftover stock by part and plant"
          data={stock}
          getRowId={(x) => x.plant + x.id}
          columns={[
            { id: "i", header: "Part number", size: 120, accessorFn: (x) => x.id, cell: ({ row }) => <ItemLink id={row.original.id} /> },
            { id: "p", header: "Plant", size: 120, accessorFn: (x) => plantName(s, x.plant) },
            { id: "u", header: "Units left over", size: 120, meta: { num: true }, accessorFn: (x) => x.strandedUnits, cell: ({ getValue }) => getValue().toLocaleString("en-US") },
            cash("v", "Value", (x) => x.stranded),
            { id: "a", header: () => <Term k="Disposition">Disposition</Term>, size: 210, accessorFn: (x) => x.action, cell: ({ row: { original: x } }) => edit ? <Select label={`Disposition of ${x.id} at ${plantName(s, x.plant)}`} value={x.action} onChange={(v) => dispose(x, { action: v })} options={[...(x.action ? [] : [{ value: "", label: "Choose" }]), ...DISPOSITIONS]} /> : x.action || "Not set" },
            { id: "r", header: "Rework cost per unit", size: 150, meta: { num: true }, accessorFn: (x) => dispositionAt(c, x.id, x.plant).unitCost || 0, cell: ({ row: { original: x }, getValue }) => /^rework/i.test(x.action) ? (hideMoney ? "Hidden" : <EditText type="number" disabled={!edit} ariaLabel={`Rework cost of ${x.id} at ${plantName(s, x.plant)}`} value={getValue()} onSave={(v) => dispose(x, { unitCost: v })} />) : "" },
          ]}
        />
      ) : (
        <p className="muted">No plant is left with stock that its planned builds will not use.</p>
      )}
      {follow.length > 0 && (
        <>
          <h3>Plant BOMs to update</h3>
          <ul className="pl-signs">
            {follow.map((f) => (
              <li key={f.item + f.plant}>
                {f.ready ? (
                  <>{plantName(s, f.plant)} has a released BOM for {f.item} Rev {f.rev}.</>
                ) : (
                  <>
                    {plantName(s, f.plant)} still needs a BOM for {f.item} Rev {f.rev}. Until then it plans from engineering's.{" "}
                    {f.draft ? <a href={"#mbom/" + f.draft}>Open the draft</a> : canEdit(user) && f.revId && (
                      <Button size="sm" variant="outline" className="ghost small" onClick={() => { const id = run("operation", { kind: "mbomCreate", fields: { item: f.item, plant: f.plant, revId: f.revId } }, "Draft started. The plant's own choices were carried over."); if (id) go("mbom/" + id); }}>Start it now</Button>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!done && <p className="muted">{plantName(s, mainPlant(s).id)} and the other plants add up to the amounts Supply Chain signs under <a href="#eco-money" onClick={(e) => { e.preventDefault(); document.getElementById("eco-money")?.scrollIntoView(); }}>Financial impact</a>.</p>}
    </section>
  );
}
