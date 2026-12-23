import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useEffect, useMemo, useState } from "react";
import { DataTable } from "../components/DataTable.jsx";
import { useStore } from "../lib/store.jsx";
import {
  ItemLink,
  Lifecycle,
  RevStatus,
  Flags,
  CopyCsv,
  Link,
  Select,
  PageIntro,
  Term,
} from "../components/ui.jsx";
import {
  CATEGORIES,
  LIFECYCLES,
  currentRev,
  pendingRev,
  scheduledRev,
  sourcingFlags,
  money,
} from "../lib/rules.js";

const columns = [
  {
    id: "number",
    header: () => <Term k="Part number">Part number</Term>,
    accessorFn: (x) => x.i.number,
    size: 120,
    cell: ({ row }) => <ItemLink id={row.original.i.id} />,
  },
  {
    id: "rev",
    header: () => <Term k="Rev">Rev</Term>,
    accessorFn: (x) => x.r.rev,
    size: 120,
    cell: ({ row: { original: { r, p, scheduled } } }) => (
      <>
        {r.rev}
        {(r.status !== "Released" || scheduled) && (
          <>
            {" "}
            <RevStatus rev={r} />
          </>
        )}
        {p && r.status === "Released" && (
          <span className="muted"> ({p.rev} pending)</span>
        )}
      </>
    ),
  },
  {
    id: "description",
    header: "Description",
    accessorFn: (x) => x.r.description,
    size: 260,
    meta: { truncate: true },
  },
  { id: "category", header: "Category", accessorFn: (x) => x.i.category, size: 120 },
  {
    id: "lifecycle",
    header: () => <Term k="Lifecycle">Lifecycle</Term>,
    accessorFn: (x) => x.r.lifecycle,
    size: 125,
    cell: ({ getValue }) => <Lifecycle value={getValue()} />,
  },
  {
    id: "cost",
    header: () => <Term k="Own cost">Own cost</Term>,
    accessorFn: (x) => x.r.cost || 0,
    size: 95,
    meta: { num: true },
    cell: ({ getValue }) => money(getValue()),
  },
  {
    id: "flags",
    header: "Supply flags",
    enableSorting: false,
    size: 170,
    accessorFn: (x) => x.f.length,
    cell: ({ row }) => <Flags flags={row.original.f} />,
  },
];

const FLAG_WORDS = {
  "Manufacturer EOL": "end of life",
  "Manufacturer NRND": "winding down",
  "Single source": "single source",
  "No approved source": "no approved source",
};
/** "3 of 27 parts need attention: 2 end of life, 1 single source." Per-flag counts match the flag filters below. */
function libraryFinding(all) {
  const order = ["No approved source", "Manufacturer EOL", "Manufacturer NRND", "Single source"];
  const total = all.length;
  if (!total) return "The library is empty. Add the first part to start.";
  const flagged = all.filter(({ f }) => f.some((x) => order.includes(x.text))).length;
  if (!flagged)
    return `All ${total.toLocaleString()} ${total === 1 ? "part has" : "parts have"} an active, approved second source.`;
  const parts = order
    .map((k) => [all.filter(({ f }) => f.some((x) => x.text === k)).length, FLAG_WORDS[k]])
    .filter(([n]) => n)
    .map(([n, w]) => `${n} ${w}`);
  return `${flagged} of ${total.toLocaleString()} ${total === 1 ? "part needs" : flagged === 1 ? "parts needs" : "parts need"} attention: ${parts.join(", ")}.`;
}

export default function ItemList() {
  const { s } = useStore();
  const [q, setQ] = useState(() => sessionStorage.getItem("plm-q") || "");
  const [cat, setCat] = useState("All");
  const [lc, setLc] = useState("All");
  const sort = "number";

  useEffect(() => {
    const on = () => setQ(sessionStorage.getItem("plm-q") || "");
    window.addEventListener("plm-search", on);
    sessionStorage.removeItem("plm-q");
    return () => window.removeEventListener("plm-search", on);
  }, []);

  const [risk, setRisk] = useState("");
  const finding = useMemo(
    () => libraryFinding(s.items.map((i) => ({ f: sourcingFlags(s, i.id) }))),
    [s],
  );
  const matches = useMemo(() => {
    const t = q.toLowerCase();
    return s.items
      .map((i) => ({
        i,
        r: currentRev(s, i.id),
        p: pendingRev(s, i.id),
        scheduled: !!scheduledRev(s, i.id),
        f: sourcingFlags(s, i.id),
      }))
      .filter(
        ({ i, r }) =>
          (cat === "All" || i.category === cat) &&
          (lc === "All" || r?.lifecycle === lc),
      )
      .filter(
        ({ i, r }) =>
          !t ||
          `${i.number} ${r?.description} ${i.category} ${Object.values(r?.attrs || {}).join(" ")}`
            .toLowerCase()
            .includes(t),
      )
      .sort((a, b) =>
        sort === "cost"
          ? (b.r?.cost || 0) - (a.r?.cost || 0)
          : sort === "description"
            ? a.r.description.localeCompare(b.r.description)
            : a.i.number.localeCompare(b.i.number),
      );
  }, [s, q, cat, lc, sort]);

  const riskViews = [
    "",
    "Manufacturer EOL",
    "Single source",
    "No approved source",
  ];
  const byRisk = (key) =>
    key
      ? matches.filter(({ f }) => f.some((flag) => flag.text === key))
      : matches;
  const rows = byRisk(risk);
  const csv = [
    [
      "Part number",
      "Rev",
      "Description",
      "Category",
      "Lifecycle",
      "Unit cost",
      "Lead time (weeks)",
    ],
    ...rows.map(({ i, r }) => [
      i.number,
      r.rev,
      r.description,
      i.category,
      r.lifecycle,
      r.cost,
      r.leadTimeWeeks,
    ]),
  ];

  return (
    <>
      <div className="page-head finding-head">
        <div>
          <h1>
            <span className="eyebrow">Part library</span>
            <span className="sr">: </span>
            <span className="finding">{finding}</span>
          </h1>
          <p className="muted asof" aria-live="polite">
            Showing {rows.length} of {s.items.length} parts, assemblies, software and
            documents.
          </p>
        </div>
        <div className="actions">
          <CopyCsv rows={csv} />
          <Link to="new-item" className="btn">
            New item
          </Link>
        </div>
      </div>
      <PageIntro
        id="items"
        purpose={
          "Open a part number to review revisions, sourcing and where it’s used."
        }
        can={[
          "Search or filter to find a part, then click its number to open it.",
          "Read the colour of the lifecycle badge: green means approved for production.",
          "Watch the flags column for supply risk.",
        ]}
      >
        <p>
          Every row is one <b>item</b>. The part number never changes; the{" "}
          <b>Rev</b> letter goes up each time an approved change (ECO) alters
          the part. "Pending" means a new revision is being prepared inside a
          change and is not yet in use.
        </p>
        <p>
          <b>Lifecycle</b> tells you if a part may be used: In Design and
          Prototype are for development, Production is for building and buying,
          Not for New Design means "keep supporting old products, do not put it
          in new ones", and Obsolete means stop using it.
        </p>
        <p>
          <b>Flags</b> warn about supply risk: only one approved manufacturer
          (single source), or the manufacturer has announced end of life (EOL)
          or "not recommended for new design" (NRND).
        </p>
      </PageIntro>
      <div className="library-tools">
        <div className="filters">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by number, description or attribute"
            aria-label="Filter items"
          />
          <Select
            label="Category"
            value={cat}
            onChange={setCat}
            options={[
              { value: "All", label: "All categories" },
              ...CATEGORIES.map((c) => c.name),
            ]}
          />
          <Select
            label="Lifecycle"
            value={lc}
            onChange={setLc}
            options={[
              { value: "All", label: "All lifecycle states" },
              ...LIFECYCLES,
            ]}
          />
        </div>
        <div className="library-risks" role="group" aria-label="Supply flags">
          {riskViews.map((key) => (
            <Button variant="ghost"
              key={key}
              className="plain"
              aria-pressed={key === risk}
              onClick={() => setRisk(key)}
            >
              {key || "All items"} <span>{byRisk(key).length}</span>
            </Button>
          ))}
        </div>
      </div>
      <DataTable
        viewKey="parts"
        label="Part library"
        data={rows}
        getRowId={(x) => x.i.id}
        columns={columns}
      />
      {!rows.length && (
          <div className="emptystate" role="status">
            <h3>No matching items</h3>
            <Button variant="outline"
              className="ghost"
              onClick={() => {
                setQ("");
                setCat("All");
                setLc("All");
                setRisk("");
              }}
            >
              Clear search and filters
            </Button>
          </div>
      )}
    </>
  );
}
