import { Input } from "../components/kit/input";
import { lazy, Suspense } from "react";
import { DataTable } from "../components/DataTable.jsx";
const AssemblyMap = lazy(() =>
  import("../components/AssemblyMap.jsx").then((m) => ({ default: m.AssemblyMap })),
);
import { Button } from "../components/kit/button";
import { TitleBlock, RevBubble } from "../components/TitleBlock.jsx";
import {
  Workflow,
  X,
  Info,
  ChevronRight,
  ChevronDown,
  Network,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useStore } from "../lib/store.jsx";
import {
  ItemLink,
  Lifecycle,
  Flags,
  CopyCsv,
  Select,
  go,
  Link,
  PageIntro,
  Term,
} from "../components/ui.jsx";
import {
  bomTree,
  flatBom,
  rolledCost,
  itemById,
  currentRev,
  lineWarning,
  sourcingFlags,
  money,
  whereUsed,
  amlOf,
  isPurchased,
} from "../lib/rules.js";

/** Open a part's page on its Where-used tab. */
const openWhereUsed = (id) => {
  sessionStorage.setItem("plm-item-tab", "where");
  go(`item-${id}`);
};

/**
 * Adds trace geometry to each visible row, in place, from the rows as drawn:
 * rails[k] is true when the vertical trace in slot k continues past this row,
 * last is true when no later sibling follows, open when its children are drawn below.
 */
function traceRows(rows) {
  const open = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const d = rows[i].n.depth;
    rows[i].rails = Array.from({ length: d }, (_, k) => !!open[k + 1]);
    rows[i].last = !open[d];
    rows[i].open = i + 1 < rows.length && rows[i + 1].n.depth > d;
    open[d] = true;
    open.length = d + 1;
  }
}

/** The trace drawing in the first cell: rails, elbow, via and the row's own pad. */
function Trace({ row }) {
  const d = row.n.depth;
  return (
    <span className="bt-trace" aria-hidden="true">
      {row.rails.map((on, k) =>
        on && k < d - 1 ? (
          <i key={k} className="bt-rail" style={{ "--k": k }} />
        ) : null,
      )}
      {d > 0 && (
        <>
          <i
            className={"bt-rail bt-elbow" + (row.last ? " last" : "")}
            style={{ "--k": d - 1 }}
          />
          <i className="bt-arm" style={{ "--k": d - 1 }} />
          <i className="bt-via" style={{ "--k": d - 1 }} />
        </>
      )}
      {row.open && <i className="bt-rail bt-drop" style={{ "--k": d }} />}
    </span>
  );
}

export default function BomExplorer({ id }) {
  const { s } = useStore();
  const [view, setView] = useState("tree");
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [selectedPath, setSelectedPath] = useState(null);
  const assemblies = s.items.filter((i) =>
    s.bomLines.some((l) => currentRev(s, i.id)?.id === l.parentRevId),
  );
  const item = itemById(s, id) || assemblies[0];
  const tree = useMemo(
    () => bomTree(s, item.id, { engineering: true }),
    [s, item.id],
  );
  const memo = useMemo(() => new Map(), [s]);
  const leaves = useMemo(() => flatBom(s, item.id), [s, item.id]);

  const [query, search] = useState("");
  const q = query.toLowerCase().trim();
  const matches = ({ item, rev, line }) =>
    [item.number, rev?.description, line?.refDes]
      .join(" ")
      .toLowerCase()
      .includes(q);
  const flat = leaves.filter(matches);
  const rows = [];
  let issues = 0;
  let hits = 0;
  let lineCount = 0;
  let deepest = 0;
  const walk = (n, parentRev, path) => {
    const start = rows.length;
    if (lineWarning(parentRev, n.rev)?.level === "error") issues++;
    if (n.depth > 0) lineCount++;
    deepest = Math.max(deepest, n.depth);
    const hit = matches(n);
    if (hit) hits++;
    rows.push({ n, parentRev, path, hit });
    n.children.forEach((c, i) => walk(c, n.rev, path + "." + i));
    if (q && !hit && rows.length === start + 1) rows.pop();
    if (view === "tree" && !q && collapsed.has(path)) rows.length = start + 1;
  };
  walk(tree, null, "0");
  traceRows(rows);

  const toggle = (p) =>
    setCollapsed((prev) => {
      const x = new Set(prev);
      x.has(p) ? x.delete(p) : x.add(p);
      return x;
    });
  const allPaths = [];
  const collect = (n, p) => {
    if (n.children.length) allPaths.push(p);
    n.children.forEach((c, i) => collect(c, `${p}.${i}`));
  };
  collect(tree, "0");

  const total = rolledCost(s, item.id, null, memo);
  const unitOf = (n) => rolledCost(s, n.item.id, null, memo);
  const topRev = currentRev(s, item.id);
  const topFlags = sourcingFlags(s, item.id);
  const shownLines = rows.filter((r) => r.n.depth > 0).length;

  const csvTree = [
    [
      "Level",
      "Part number",
      "Rev",
      "Description",
      "Lifecycle",
      "Qty",
      "Extended qty",
      "Ref des",
      "Unit cost",
      "Extended cost",
    ],
    ...rows.map(({ n }) => [
      n.depth,
      n.item.number,
      n.rev?.rev,
      n.rev?.description,
      n.rev?.lifecycle,
      n.qty,
      n.extQty,
      n.line?.refDes || "",
      unitOf(n).toFixed(3),
      (unitOf(n) * n.extQty).toFixed(2),
    ]),
  ];
  const csvFlat = [
    [
      "Part number",
      "Rev",
      "Description",
      "Total qty",
      "Unit cost",
      "Extended cost",
    ],
    ...flat.map((r) => [
      r.item.number,
      r.rev.rev,
      r.rev.description,
      r.qty,
      r.rev.cost,
      (r.rev.cost * r.qty).toFixed(2),
    ]),
  ];

  // Column ids double as the names in the Columns menu and the cells' data-l.
  const treeColumns = [
    {
      id: "Part number",
      header: () => (
        <span className="bt-head">
          <span className="bt-head-lvl">Lvl</span>
          Part number
        </span>
      ),
      size: 250,
      meta: { sticky: true },
      cell: ({ row: { original } }) => {
        const { n, path } = original;
        const has = n.children.length > 0;
        const isShut = collapsed.has(path);
        return (
          <span className="bt-cell" style={{ "--d": n.depth }}>
            <span className="bt-lvl">
              <span className="sr">Level </span>
              {n.depth}
            </span>
            <Trace row={original} />
            <span className="bt-mark">
              {has && !q ? (
                <button
                  type="button"
                  className="bt-tog"
                  onClick={() => toggle(path)}
                  aria-label={`${isShut ? "Expand" : "Collapse"} ${n.item.number}`}
                  aria-expanded={!isShut}
                >
                  {isShut ? (
                    <ChevronRight size={16} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={16} aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span className={"bt-pad" + (has ? " asm" : "")} />
              )}
            </span>
            <ItemLink id={n.item.id} />
          </span>
        );
      },
    },
    {
      id: "Description",
      size: 230,
      meta: { truncate: true },
      accessorFn: (r) => r.n.rev?.description || "",
      header: () => <span className="bh" data-col="desc">Description</span>,
      cell: ({ getValue }) => getValue(),
    },
    {
      id: "Rev",
      size: 64,
      header: () => <span className="bh" data-col="rev">Rev</span>,
      cell: ({ row }) => (
        <span className="bt-rev">{row.original.n.rev?.rev}</span>
      ),
    },
    {
      id: "Lifecycle",
      size: 120,
      header: () => <span className="bh" data-col="lc">Lifecycle</span>,
      cell: ({ row }) => <Lifecycle value={row.original.n.rev?.lifecycle} />,
    },
    {
      id: "Qty",
      size: 70,
      meta: { num: true },
      header: () => <span className="bh" data-col="qty">Qty</span>,
      cell: ({ row: { original: { n } } }) => (n.depth ? n.qty : ""),
    },
    {
      id: "Ext qty",
      size: 86,
      meta: { num: true },
      header: () => (
        <span className="bh" data-col="extq">
          <Term k="Ext qty">Ext qty</Term>
        </span>
      ),
      cell: ({ row: { original: { n } } }) =>
        n.depth ? n.extQty.toLocaleString() : "",
    },
    {
      id: "Ref des",
      size: 100,
      header: () => (
        <span className="bh" data-col="ref">
          <Term k="Ref des">Ref des</Term>
        </span>
      ),
      cell: ({ row }) => (
        <span className="bt-ref">{row.original.n.line?.refDes}</span>
      ),
    },
    {
      id: "Unit cost",
      size: 100,
      meta: { num: true },
      header: () => <span className="bh" data-col="unit">Unit cost</span>,
      cell: ({ row: { original: { n } } }) => money(unitOf(n)),
    },
    {
      id: "Ext cost",
      size: 108,
      meta: { num: true },
      header: () => <span className="bh" data-col="extc">Ext cost</span>,
      cell: ({ row: { original: { n } } }) => (
        <b className="bt-ext">{money(unitOf(n) * n.extQty)}</b>
      ),
    },
    {
      id: "Flags",
      size: 160,
      header: () => <span className="bh" data-col="flags">Flags</span>,
      cell: ({ row: { original: { n, parentRev } } }) => {
        const w = lineWarning(parentRev, n.rev);
        const flags = sourcingFlags(s, n.item.id).filter(
          (f) => f.level === "error" || f.level === "warn",
        );
        return (
          <span className="bt-flags">
            {w && (
              <span className={`flag ${w.level}`} title={w.text}>
                {w.level === "error"
                  ? `${n.rev?.lifecycle} in Production`
                  : "NFND in Production"}
              </span>
            )}
            <Flags flags={flags} />
          </span>
        );
      },
    },
    {
      id: "Actions",
      size: 92,
      enableResizing: false,
      header: () => (
        <span className="bh" data-col="act">
          <span className="sr">Row actions</span>
        </span>
      ),
      cell: ({ row: { original: { n, path } } }) => (
        <span className="bt-acts">
          <button
            type="button"
            className="bt-act"
            title={`Inspect ${n.item.number}`}
            aria-label={`Inspect ${n.item.number}`}
            aria-pressed={selectedPath === path}
            onClick={() =>
              setSelectedPath((prev) => (prev === path ? null : path))
            }
          >
            <Info size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="bt-act"
            title={`Where used: ${n.item.number}`}
            aria-label={`Where used: ${n.item.number}`}
            onClick={() => openWhereUsed(n.item.id)}
          >
            <Network size={16} aria-hidden="true" />
          </button>
        </span>
      ),
    },
  ];
  const flatColumns = [
    { id: "part", header: "Part number", size: 140, meta: { sticky: true }, accessorFn: (r) => r.item.number, cell: ({ row }) => <ItemLink id={row.original.item.id} /> },
    { id: "desc", header: "Description", size: 260, meta: { truncate: true }, accessorFn: (r) => r.rev.description },
    { id: "rev", header: "Rev", size: 70, accessorFn: (r) => r.rev.rev },
    { id: "lc", header: "Lifecycle", size: 120, accessorFn: (r) => r.rev.lifecycle, cell: ({ getValue }) => <Lifecycle value={getValue()} /> },
    { id: "qty", header: "Total qty", size: 100, meta: { num: true }, accessorFn: (r) => r.qty, cell: ({ getValue }) => getValue().toLocaleString() },
    { id: "unit", header: "Unit cost", size: 100, meta: { num: true }, accessorFn: (r) => r.rev.cost, cell: ({ getValue }) => money(getValue()) },
    { id: "extc", header: "Ext cost", size: 100, meta: { num: true }, accessorFn: (r) => r.rev.cost * r.qty, cell: ({ getValue }) => money(getValue()) },
    { id: "flags", header: "Flags", size: 190, enableSorting: false, accessorFn: () => 0, cell: ({ row }) => <Flags flags={sourcingFlags(s, row.original.item.id)} /> },
  ];

  const flatTotal = flat.reduce((sum, r) => sum + r.rev.cost * r.qty, 0);
  // One footer cell per column (no spans), so hiding a column on a phone keeps the total aligned.
  const footerCells = (cols, first, label, sum) =>
    cols.map((c, i) => {
      const key = c.id;
      if (i === 0)
        return (
          <td key={key} data-l={key} className="dt-sticky bt-total-lines">
            {first}
          </td>
        );
      if (key === "Ext cost" || key === "extc")
        return (
          <td key={key} data-l={key} className="num bt-total-sum">
            <span className="bt-total-k">Total ext cost</span>
            {money(sum)}
          </td>
        );
      if (i === 1)
        return (
          <td key={key} data-l={key} className="bt-total-label">
            {label}
          </td>
        );
      return <td key={key} data-l={key} />;
    });
  const treeFooter = (
    <tr className="bt-total">
      {footerCells(
        treeColumns,
        <>
          {q ? `${shownLines} of ${lineCount} lines` : `${lineCount} lines`}
          <small>
            {leaves.length} unique parts, {deepest}{" "}
            {deepest === 1 ? "level" : "levels"}
          </small>
        </>,
        <>
          <Term k="Rolled-up cost">Rolled-up cost</Term> for one {item.number}
        </>,
        total,
      )}
    </tr>
  );
  const flatFooter = (
    <tr className="bt-total">
      {footerCells(
        flatColumns,
        `${flat.length} parts`,
        q ? "Matching parts only" : "Gross requirement for one unit",
        flatTotal,
      )}
    </tr>
  );

  const selectedRow = view === "tree" ? rows.find((r) => r.path === selectedPath) || null : null;
  const selectedUnit = selectedRow ? unitOf(selectedRow.n) : 0;
  const selectedFlags = selectedRow ? sourcingFlags(s, selectedRow.n.item.id) : [];
  const selectedSources = selectedRow ? amlOf(s, selectedRow.n.item.id).length : 0;
  const selectedParents = selectedRow ? whereUsed(s, selectedRow.n.item.id).length : 0;

  return (
    <>
      <div className="bom-head">
        <p className="bom-eyebrow">BOM explorer</p>
        <div className="bom-pick">
          <Select
            label="Choose assembly"
            value={item.id}
            onChange={(v) => go(`bom-${v}`)}
            options={assemblies.map((a) => ({
              value: a.id,
              label: `${a.number} ${currentRev(s, a.id).description}`,
            }))}
          />
        </div>
      </div>
      <TitleBlock
        label="Top assembly title block"
        revLabel={<Term k="Rev">Rev</Term>}
        rev={<RevBubble letter={topRev?.rev} />}
        cells={[
          {
            key: "d",
            label: "Top assembly",
            kind: "big",
            children: <h1>{topRev?.description}</h1>,
          },
          {
            key: "pn",
            label: "Part number",
            kind: "code",
            children: (
              <Link to={`item-${item.id}`} className="pn-big">
                {item.number}
              </Link>
            ),
          },
          {
            key: "lc",
            label: <Term k="Lifecycle">Lifecycle</Term>,
            children: (
              <span className="tb-chips">
                <Lifecycle value={topRev?.lifecycle} />
                <Flags flags={topFlags} />
              </span>
            ),
          },
          { key: "cat", label: "Category", children: item.category },
          { key: "own", label: "Owner", children: item.owner || "Not set" },
        ]}
        bar={
          <dl className="bom-figs">
            <div>
              <dt>
                <Term k="Rolled-up cost">Rolled-up cost</Term>
              </dt>
              <dd>{money(total)}</dd>
            </div>
            <div>
              <dt>BOM lines</dt>
              <dd>{lineCount}</dd>
            </div>
            <div>
              <dt>Unique parts</dt>
              <dd>{leaves.length}</dd>
            </div>
            <div>
              <dt>Levels</dt>
              <dd>{deepest}</dd>
            </div>
            <div className={issues ? "is-late" : ""}>
              <dt>Lifecycle problems</dt>
              <dd>{issues || "None"}</dd>
            </div>
          </dl>
        }
      />
      <PageIntro
        id="bom"
        purpose={
          "Explore assemblies or switch to totals for quantities per finished unit."
        }
        can={[
          "Click + or the minus sign to open or close an assembly.",
          "Switch to Flattened totals to see the gross requirement: how many of each part one product needs, before stock and open orders.",
          "Copy the table into Excel with Copy CSV.",
        ]}
      >
        <p>
          The <b>indented tree</b> is the full recipe. Level 0 is the product
          you picked; each indent is one level down. <b>Qty</b> is how many go
          into the line directly above; <b>Ext qty</b> (extended) multiplies all
          the way up, so 16 memory chips per card times 4 cards shows 64 per
          workstation.
        </p>
        <p>
          <b>Unit cost</b> on an assembly is rolled up: its own assembly cost
          plus every child times its quantity. The <b>flattened</b> view adds up
          every lowest-level part across all branches, which is the gross
          requirement for one unit: before stock on hand, open orders and
          minimum order sizes. A red lifecycle flag means a Production product
          contains a part that is In Design or Obsolete. Open any part number to
          see its details, or go to <Link to="items">Items</Link>.
        </p>
      </PageIntro>
      <div className="filters bomtools">
        <div className="seg" role="group" aria-label="View">
          <Button
            className={view === "tree" ? "on" : ""}
            onClick={() => setView("tree")}
          >
            Indented tree
          </Button>
          <Button
            className={view === "flat" ? "on" : ""}
            onClick={() => setView("flat")}
          >
            Flattened totals
          </Button>
          <Button
            variant="ghost"
            className={view === "map" ? "on" : ""}
            aria-pressed={view === "map"}
            onClick={() => setView("map")}
          >
            <Workflow size={16} />
            Assembly map
          </Button>
        </div>
        <Input
          type="search"
          aria-label="Search BOM"
          placeholder={
            view === "tree" ? "Find part or reference…" : "Find part…"
          }
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {view === "tree" && !q && (
          <>
            <Button variant="outline" className="ghost" onClick={() => setCollapsed(new Set())}>
              Expand all
            </Button>
            <Button variant="outline"
              className="ghost"
              onClick={() =>
                setCollapsed(new Set(allPaths.filter((p) => p !== "0")))
              }
            >
              Collapse to level 1
            </Button>
          </>
        )}
        <CopyCsv
          label={view === "map" ? "Copy filtered tree" : "Copy CSV"}
          rows={view !== "flat" ? csvTree : csvFlat}
        />
      </div>

      {q && (
        <div className="matches" role="status">
          <span>
            {view !== "flat" ? hits : flat.length} matches
            {view !== "flat" && hits > 0
              ? ". Parent assemblies shown for context"
              : ""}
          </span>
          <Button variant="ghost" className="plain" onClick={() => search("")}>
            Clear search
          </Button>
        </div>
      )}
      {view === "map" ? (
        <Suspense
          fallback={
            <div className="map-shell" aria-busy="true" aria-label="Loading assembly map">
              <span className="sk" style={{ height: 46, margin: 12 }} />
              <span className="sk" style={{ height: 320, margin: 12 }} />
            </div>
          }
        >
          <AssemblyMap key={item.id + ":" + q} rows={rows} query={q} />
        </Suspense>
      ) : (
        <div
          role="region"
          aria-label="Bill of materials"
          className={"bom-layout" + (selectedRow ? " has-inspector" : "")}
        >
          <div className="bom-main">
            {view === "tree" ? (
              <DataTable
                viewKey="bom-tree"
                label="Indented BOM"
                sortable={false}
                data={rows}
                getRowId={(r) => r.path}
                footer={rows.length ? treeFooter : null}
                rowProps={(r) => {
                  const hasErr =
                    lineWarning(r.parentRev, r.n.rev)?.level === "error" ||
                    sourcingFlags(s, r.n.item.id).some((f) => f.level === "error");
                  return {
                    "data-hit": !!q && r.hit,
                    "aria-selected": selectedPath === r.path,
                    className: [
                      `lv${Math.min(r.n.depth, 3)}`,
                      "bt-row",
                      r.n.children.length ? "bt-asm" : "",
                      hasErr ? "row-critical" : "",
                      selectedPath === r.path ? "bom-selected" : "",
                    ]
                      .filter(Boolean)
                      .join(" "),
                    onClick: (e) => {
                      if (!e.target.closest("a,button"))
                        setSelectedPath((prev) => (prev === r.path ? null : r.path));
                    },
                  };
                }}
                columns={treeColumns}
                empty="No matching parts. Clear the search to see the whole BOM."
              />
            ) : (
              <DataTable
                viewKey="bom-flat"
                label="Flattened BOM totals"
                data={flat}
                getRowId={(r) => r.item.id}
                footer={flat.length ? flatFooter : null}
                columns={flatColumns}
                empty="No matching parts. Clear the search to see every part."
              />
            )}
          </div>
          {selectedRow && (
            <aside className="bom-inspector" aria-label="Selected component details">
              <div className="bom-inspector-head">
                <div>
                  <h3>{selectedRow.n.item.number}</h3>
                  <small className="muted">
                    Rev {selectedRow.n.rev?.rev || "none"}, level {selectedRow.n.depth}
                  </small>
                </div>
                <Button
                  variant="ghost"
                  className="plain small"
                  aria-label="Close inspector"
                  onClick={() => setSelectedPath(null)}
                >
                  <X size={16} />
                </Button>
              </div>
              <p className="bom-inspector-desc">
                {selectedRow.n.rev?.description}
              </p>
              <div className="flags">
                <Lifecycle value={selectedRow.n.rev?.lifecycle} />
                <Flags flags={selectedFlags} />
              </div>
              <dl>
                <dt>Qty per assembly</dt>
                <dd>{selectedRow.n.depth ? selectedRow.n.qty : "Top"}</dd>
                <dt>Extended qty</dt>
                <dd>{selectedRow.n.depth ? selectedRow.n.extQty.toLocaleString() : "1"}</dd>
                <dt>Unit cost</dt>
                <dd>{money(selectedUnit)}</dd>
                <dt>Extended cost</dt>
                <dd>{money(selectedUnit * selectedRow.n.extQty)}</dd>
                <dt>Approved sources</dt>
                <dd>{selectedSources}</dd>
                <dt>Where used</dt>
                <dd>{selectedParents} assemblies</dd>
              </dl>
              <div className="bom-inspector-links">
                <Link to={`item-${selectedRow.n.item.id}`} className="btn ghost small btnlike">
                  Open part
                </Link>
                {isPurchased(s, selectedRow.n.item.id) && (
                  <a href={`#scenario/${selectedRow.n.item.id}`} className="btn ghost small btnlike">
                    What-if
                  </a>
                )}
                <Link to="new-eco" className="btn small btnlike">
                  New ECO
                </Link>
              </div>
            </aside>
          )}
        </div>
      )}
    </>
  );
}
