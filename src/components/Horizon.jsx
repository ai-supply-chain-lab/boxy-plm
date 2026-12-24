import { multiPlant, plantBuilds, plantName, plantsOf } from "../lib/plants.js";
import { useState, useMemo } from "react";
import { useStore } from "../lib/store.jsx";
import { months, parseForecast, horizon, horizonByPlant } from "../lib/horizon.js";
import { currentRev, isPurchased } from "../lib/rules.js";
import { Button } from "./kit/button";
import { Input } from "./kit/input";
import "./horizon.css";
const scenarios = { Base: 100, Conservative: 80, Upside: 130 };
const number = (n) => n.toLocaleString("en-US");
const dateLabel = (m) =>
  new Date(m + "-01T12:00Z").toLocaleString("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
const sample = () =>
  [
    "Product,Plant,Program,Month,Quantity,Confirmed",
    ...months("2027-01").map((m, i) =>
      [
        "100-00010",
        "DEMO",
        "Atlas",
        m,
        61 + 4 * i + (i % 3) * 6,
        "No",
      ].join(","),
    ),
  ].join("\n");
function download(name, rows) {
  const body = rows
    .map((row) =>
      row
        .map((v) => {
          let str = String(v ?? "");
          if (typeof v === "string" && /^[=+@-]/.test(str)) str = "'" + str;
          return '"' + str.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
const unique = (a) => [...new Set(a)];
export function Horizon() {
  const { s } = useStore();
  const [source, setSource] = useState(null),
    [plant, setPlant] = useState(""),
    [mapping, map] = useState({}),
    [error, fail] = useState("");
  const [scenario, choose] = useState("Base"),
    [start, begin] = useState(
      new Date().toLocaleDateString("sv-SE").slice(0, 7),
    ),
    [day, build] = useState(1);
  const [change, select] = useState(""),
    [swap, edit] = useState({
      from: "320-00310",
      to: "320-00315",
      date: "2027-04-01",
    });
  const [part, focus] = useState(""),
    [metric, measure] = useState("qty"),
    [query, search] = useState("");
  const options = useMemo(
    () => s.items.filter((x) => !s.hidden?.items?.includes(x.id)),
    [s],
  );
  const products = options.filter((x) => !isPurchased(s, x.id));
  const plants = unique((source?.rows || []).map((r) => r.plant));
  const rows = useMemo(
    () =>
      source
        ? source.rows.filter((x) => x.plant === plant)
        : plantBuilds(s)
            .filter((x) => x.date)
            .map((x) => ({
              month: x.date.slice(0, 7),
              material: x.itemId,
              qty: x.qty,
              plant: x.plant,
            })),
    [source, plant, s],
  );
  // An imported plant name that matches one of ours is planned as that plant. Any other name uses company stock.
  const site = source && plantsOf(s).find((p) => [p.id, p.name].some((x) => x.toLowerCase() === plant.trim().toLowerCase()));
  const many = multiPlant(s),
    split = many && (!source || !!site),
    only = source ? site?.id || "" : plant;
  const codes = unique(rows.map((r) => r.material));
  const ids = new Set(products.map((x) => x.id));
  const mapped = (id) =>
    Object.hasOwn(mapping, id) ? mapping[id] : ids.has(id) ? id : "";
  const missing = codes.filter((id) => !mapped(id));
  const mode =
    change === "swap"
      ? "Proposed replacement"
      : change
        ? "Preview " + change
        : "Released BOMs";
  function reset() {
    focus("");
    search("");
    choose("Base");
    select("");
    map({});
    build(1);
    fail("");
  }
  function load(text, name, demo = false) {
    try {
      const parsed = parseForecast(text);
      reset();
      setSource({ name, rows: parsed, demo });
      setPlant(parsed[0].plant);
      begin(parsed.map((x) => x.month).sort()[0]);
      if (demo) {
        select("swap");
        edit({ from: "320-00310", to: "320-00315", date: "2027-04-01" });
        focus("320-00310");
      }
    } catch (e) {
      fail(e.message + " Previous preview unchanged.");
    }
  }
  const preview = useMemo(() => {
    try {
      if (missing.length)
        return {
          error:
            "Map or explicitly exclude " + missing.length + " materials below.",
        };
      const included = rows
        .filter((x) => mapped(x.material) !== "skip")
        .map((x) => ({ ...x, material: mapped(x.material) }));
      const sited = site ? included.map((x) => ({ ...x, plant: site.id })) : included;
      const result = (split ? horizonByPlant : horizon)(s, sited, {
        ...(split && { only }),
        start,
        day,
        percent: scenarios[scenario],
        ecoId: change === "swap" ? "" : change,
        swap: change === "swap" ? swap : null,
      });
      return {
        ...result,
        outside: included.filter((x) => !result.axis.includes(x.month)).length,
      };
    } catch (e) {
      return { error: e.message };
    }
  }, [rows, s, mapping, day, start, scenario, swap, change, split, only, site]);
  const parts = preview.parts || [],
    chosen =
      parts.find((x) => x.id === part) ||
      parts.find((x) => x.transition) ||
      parts[0];
  const shown = parts.filter(
    (x) =>
      x.id.includes(query.trim()) ||
      currentRev(s, x.id)
        ?.description.toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const transitions = parts.filter((x) => x.transition);
  const metrics = {
    qty: "Gross demand",
    net: "Net need",
    suggested: "Pack-adjusted receipts",
    closing: "Closing stock",
  };
  const label = source ? plant : plant ? plantName(s, plant) : many ? "All plants" : "";
  const prefix = [source?.name || "Build plan", label, scenario, mode];
  // rows planned by plant end with the plant they belong to
  const tagged = (r) => (split ? [prefix[0], plantName(s, r.at(-1)), ...prefix.slice(2), ...r.slice(0, -1)] : [...prefix, ...r]);
  const headers = ["Source", "Plant", "Scenario", "Basis"];
  const filename =
    "Boxy-" + start + "-" + scenario + (change ? "-PREVIEW" : "");
  return (
    <section className="horizon">
      <div className="hz-head">
        <div>
          <h2>Forecast bridge</h2>
          <p>
            {source?.name || "Existing build dates only"} · {mode} · Preview
            only
          </p>
          {many && (
            <p>
              {split
                ? "Each plant is planned on its own stock, build dates and plant BOMs" + (only ? "." : ", then added up.")
                : "This file names no plant of ours, so it is planned on company stock and engineering BOMs."}
            </p>
          )}
        </div>
        <div className="hz-actions">
          <Button
            variant="outline"
            onClick={() =>
              load(sample(), "Illustrative controller change", true)
            }
          >
            Try cutover demo
          </Button>
          <Button asChild>
            <label>
              Import forecast CSV
              <input
                hidden
                type="file"
                accept=".csv,text/csv"
                aria-label="Import forecast CSV"
                onChange={async (e) => {
                  const f = e.target.files[0];
                  e.target.value = "";
                  if (f)
                    try {
                      load(await f.text(), f.name);
                    } catch {
                      fail("Unable to read file.");
                    }
                }}
              />
            </label>
          </Button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>Import format and timing assumptions</summary>
        <p>
          Use one row per product and month: Product, Month (YYYY-MM) and
          Quantity, with optional Plant, Program and Confirmed (Yes or No)
          columns. Confirmed rows stay fixed in every scenario. Do not add
          orders that are already in the forecast. Map independent product
          demand only. Exclude dependent components and duplicate totals.
        </p>
        <p>
          One build day per month. Balances start with workspace on-hand, shared
          across a plant's products and never between plants. One supplier order
          serves every plant, so the minimum and pack apply to the total. Dated receipts through build day
          cover demand. Later receipts carry forward. Undated and overdue POs are excluded.
          Order dates use supplier lead time in calendar weeks. Net need
          includes the reserve, then MOQ and pack rounding are applied. No
          demand means no replenishment. Exposure assumes suggested receipts
          arrive on time and no other uses beyond this plan.
        </p>
        <p>
          CSV data stays in this view until you leave Supply plan or reload. No
          orders, approvals or plans are changed.
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            download(
              "Boxy_forecast_sample",
              sample()
                .split("\n")
                .map((r) => r.split(",")),
            )
          }
        >
          Download sample CSV
        </Button>
      </details>
      {source && (
        <details key={source.name + plant} open={missing.length > 0}>
          <summary>
            Product mapping · {codes.length} forecast codes ·{" "}
            {codes.filter((id) => mapped(id) === "skip").length} excluded
          </summary>
          <div className="hz-controls">
            {codes.map((id) => (
              <label key={id}>
                {id}
                <select
                  value={mapped(id)}
                  onChange={(e) => map({ ...mapping, [id]: e.target.value })}
                >
                  <option value="">Choose a product</option>
                  <option value="skip">Exclude</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id} · {currentRev(s, p.id)?.description}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
      )}
      <div className="hz-controls">
        {source && (
          <label>
            Plant
            <select
              value={plant}
              onChange={(e) => {
                setPlant(e.target.value);
                map({});
              }}
            >
              {plants.map((x) => (
                <option key={x} value={x}>
                  {x || "Unspecified"}
                </option>
              ))}
            </select>
          </label>
        )}
        {!source && many && (
          <label>
            Plant
            <select value={plant} onChange={(e) => setPlant(e.target.value)}>
              <option value="">All plants</option>
              {plantsOf(s).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          First month
          <Input
            type="month"
            value={start}
            onChange={(e) => begin(e.target.value)}
          />
        </label>
        <label>
          Build day
          <select value={day} onChange={(e) => build(+e.target.value)}>
            {Array.from({ length: 28 }, (_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>
        </label>
        <label>
          Effectivity
          <select
            value={change}
            onChange={(e) => {
              select(e.target.value);
              focus("");
            }}
          >
            <option value="">Released revisions</option>
            <option value="swap">Proposed replacement</option>
            {s.changes
              .filter(
                (c) =>
                  c.type === "ECO" &&
                  ["Draft", "In Review", "Approved"].includes(c.status) &&
                  c.effectiveDate,
              )
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} · {c.effectiveDate}
                </option>
              ))}
          </select>
        </label>
        {source && (
          <Button
            variant="ghost"
            onClick={() => {
              reset();
              setSource(null);
              setPlant("");
              begin(new Date().toLocaleDateString("sv-SE").slice(0, 7));
            }}
          >
            Clear import
          </Button>
        )}
      </div>
      {change === "swap" && (
        <div className="hz-controls">
          {[
            ["from", "Old part"],
            ["to", "Replacement"],
          ].map(([key, name]) => (
            <label key={key}>
              {name}
              <Input
                list="hz-parts"
                value={swap[key]}
                onChange={(e) => edit({ ...swap, [key]: e.target.value })}
              />
            </label>
          ))}
          <datalist id="hz-parts">
            {options
              .filter((p) => isPurchased(s, p.id))
              .map((p) => (
                <option key={p.id} value={p.id} />
              ))}
          </datalist>
          <label>
            Cutover date
            <Input
              type="date"
              value={swap.date}
              onChange={(e) => edit({ ...swap, date: e.target.value })}
            />
          </label>
          <span>Simulation · 1:1 across all forecast BOMs</span>
        </div>
      )}
      <div className="hz-actions">
        {Object.entries(scenarios).map(([key, p]) => (
          <Button
            size="sm"
            key={key}
            aria-pressed={scenario === key}
            variant={key === scenario ? "default" : "outline"}
            onClick={() => choose(key)}
          >
            {key} · {p}%
          </Button>
        ))}
      </div>
      {preview.error ? (
        <p role="alert">{preview.error}</p>
      ) : (
        <>
          {preview.outside > 0 && (
            <p>{preview.outside} rows outside the selected horizon.</p>
          )}
          {preview.warnings.length > 0 && (
            <p className="hz-note">{preview.warnings.join(" ")}</p>
          )}
          {transitions.length > 0 && (
            <div className="hz-impact">
              {transitions.map((x) => (
                <button type="button" key={x.id} onClick={() => focus(x.id)}>
                  <strong>
                    {x.id} · {x.transition.type}
                  </strong>
                  <span>
                    {x.transition.order} · {x.transition.when}
                  </span>
                  {x.transition.type === "Removed" ? (
                    <>
                      <b>
                        {x.retired
                          ? "Last order by " +
                            (x.last?.orderBy || (x.last ? "unknown" : "—"))
                          : "Demand continues elsewhere"}
                      </b>
                      <span>
                        {x.retired
                          ? number(x.remaining) +
                            " units at risk at horizon end"
                          : "Check shared demand"}
                      </span>
                    </>
                  ) : (
                    <>
                      <b>
                        First order by{" "}
                        {x.first?.orderBy || (x.first ? "unknown" : "—")}
                      </b>
                      <span>
                        {number(x.first?.suggested || 0)} units in first receipt
                      </span>
                    </>
                  )}
                </button>
              ))}
            </div>
          )}
          <div className="hz-head">
            <h3>{parts.length} purchased parts</h3>
            <div className="hz-actions">
              <Input
                aria-label="Find forecast part"
                placeholder="Find part or description"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <select
                aria-label="Monthly measure"
                value={metric}
                onChange={(e) => measure(e.target.value)}
              >
                {Object.entries(metrics).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="hz-scroll" tabIndex={0}>
            <table aria-label="Monthly component forecast">
              <thead>
                <tr>
                  <th>{metrics[metric]}</th>
                  {preview.axis.map((m) => (
                    <th key={m}>{dateLabel(m)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((x) => (
                  <tr key={x.id} aria-selected={x.id === chosen?.id}>
                    <th>
                      <button onClick={() => focus(x.id)}>{x.id}</button>
                    </th>
                    {x.series.map((b) => (
                      <td key={b.day} className={b.net ? "hz-gap" : ""}>
                        {number(b[metric])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Select a part for its monthly balance. Amber cells need extra
            supply.
          </p>
          {chosen && (
            <>
              <h3>
                {chosen.id} · {currentRev(s, chosen.id)?.description}
              </h3>
              <p>
                Minimum {chosen.terms.moq || 1} · Multiple{" "}
                {chosen.terms.pack || 1} · Lead{" "}
                {chosen.terms.leadTimeWeeks ?? "unknown"} weeks ·{" "}
                {chosen.undated} undated or overdue units excluded
                {chosen.plants.some((p) => p.net > 0) &&
                  " · Short at " + chosen.plants.filter((p) => p.net > 0).map((p) => plantName(s, p.plant) + " " + number(p.net)).join(", ")}
              </p>
              <div className="hz-scroll" tabIndex={0}>
                <table aria-label="Projected stock">
                  <thead>
                    <tr>
                      <th>Units</th>
                      {preview.axis.map((m) => (
                        <th key={m}>{dateLabel(m)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries({
                      opening: "Opening",
                      before: "PO by build",
                      qty: "Gross demand",
                      net: "Net need",
                      suggested: "Rounded receipt",
                      late: "PO after build",
                      closing: "Closing",
                      orderBy: "Order by",
                    }).map(([k, v]) => (
                      <tr key={k}>
                        <th>{v}</th>
                        {chosen.series.map((b) => (
                          <td
                            key={b.day}
                            className={k === "net" && b.net ? "hz-gap" : ""}
                          >
                            {k === "orderBy" ? b[k] || "—" : number(b[k])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="hz-actions">
            <Button
              variant="outline"
              onClick={() =>
                download(filename + "-products", [
                  [...headers, "Build_date", "Product", "Units", "Revision"],
                  ...preview.inputs.map(tagged),
                ])
              }
            >
              Export product demand
            </Button>
            <Button
              variant="outline"
              disabled={!preview.trace.length}
              onClick={() =>
                download(filename + "-BOM", [
                  [
                    ...headers,
                    "Build_date",
                    "Product",
                    "Parent",
                    "Parent_rev",
                    "Effective",
                    "ECO",
                    "Component",
                    "Component_rev",
                    "Per_parent",
                    "Gross",
                    "Proposed_cutover",
                  ],
                  ...preview.trace.map(tagged),
                ])
              }
            >
              Export effective BOM
            </Button>
            <Button
              variant="outline"
              disabled={!parts.length}
              onClick={() =>
                download(filename + "-impact", [
                  [
                    ...headers,
                    "Part",
                    "Build_date",
                    "Opening",
                    "PO_by_build",
                    "Gross",
                    "Net_need",
                    "Rounded_receipt",
                    "PO_after_build",
                    "Closing",
                    "Order_by",
                    "Transition",
                    "Effective",
                    "Exposed_end_stock",
                  ],
                  ...parts.flatMap((x) =>
                    x.series.map((b) => [
                      ...prefix,
                      x.id,
                      b.day,
                      b.opening,
                      b.before,
                      b.qty,
                      b.net,
                      b.suggested,
                      b.late,
                      b.closing,
                      b.orderBy,
                      x.transition?.type,
                      x.transition?.when,
                      x.retired && b === x.series.at(-1) ? x.remaining : "",
                    ]),
                  ),
                ])
              }
            >
              Export monthly impact
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
