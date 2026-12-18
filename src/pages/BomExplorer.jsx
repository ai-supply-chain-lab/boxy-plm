import { Input } from "../components/kit/input";
import { lazy, Suspense } from "react";
import { DataTable } from "../components/DataTable.jsx";
const AssemblyMap = lazy(() =>
  import("../components/AssemblyMap.jsx").then((m) => ({ default: m.AssemblyMap })),
);
import { Button } from "../components/kit/button";
import { Workflow, Boxes, Cpu, X, Info } from "lucide-react";
import { useMemo, useState } from "react";
import { useStore } from "../lib/store.jsx";
import {
  ItemLink,
  Lifecycle,
  Flags,
  Icon,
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
  const walk = (n, parentRev, path) => {
    const start = rows.length;
    if (lineWarning(parentRev, n.rev)?.level === "error") issues++;
    const hit = matches(n);
    if (hit) hits++;
    rows.push({ n, parentRev, path, hit });
    n.children.forEach((c, i) => walk(c, n.rev, path + "." + i));
    if (q && !hit && rows.length === start + 1) rows.pop();
    if (view === "tree" && !q && collapsed.has(path)) rows.length = start + 1;
  };
  walk(tree, null, "0");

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
      rolledCost(s, n.item.id, null, memo).toFixed(3),
      (rolledCost(s, n.item.id, null, memo) * n.extQty).toFixed(2),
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

  const treeColumns = [
    {
      id: "part",
      header: "Part number",
      size: 240,
      meta: { sticky: true },
      cell: ({ row: { original: { n, path } } }) => {
        const has = n.children.length > 0;
        return (
          <span
            className="tree bom-tree-cell"
            style={{ "--indent": n.depth, paddingLeft: n.depth * 18 }}
          >
            {n.depth > 0 && (
              <span className="bom-guides" aria-hidden="true">
                {Array.from({ length: n.depth }, (_, idx) => (
                  <span key={idx} className="bom-guide-rail" />
                ))}
              </span>
            )}
            {has && !q ? (
              <Button
                className="tw"
                onClick={() => toggle(path)}
                aria-label={collapsed.has(path) ? "Expand" : "Collapse"}
                aria-expanded={!collapsed.has(path)}
              >
                <Icon name={collapsed.has(path) ? "right" : "down"} size={14} />
              </Button>
            ) : (
              <span className="tw-sp" />
            )}
            {has ? (
              <Boxes size={14} className="bom-ico" aria-hidden="true" />
            ) : (
              <Cpu size={14} className="bom-ico leaf" aria-hidden="true" />
            )}
            {has && <span className="bom-lvl-tag">L{n.depth}</span>}
            <ItemLink id={n.item.id} />
            <button
              type="button"
              className="bom-inspect-btn"
              title={`Inspect ${n.item.number}`}
              aria-label={`Inspect ${n.item.number}`}
              aria-pressed={selectedPath === path}
              onClick={() =>
                setSelectedPath((prev) => (prev === path ? null : path))
              }
            >
              <Info size={13} aria-hidden="true" />
            </button>
          </span>
        );
      },
    },
    { id: "desc", header: "Description", size: 240, cell: ({ row }) => row.original.n.rev?.description },
    { id: "rev", header: "Rev", size: 60, cell: ({ row }) => row.original.n.rev?.rev },
    { id: "lc", header: "Lifecycle", size: 120, cell: ({ row }) => <Lifecycle value={row.original.n.rev?.lifecycle} /> },
    { id: "qty", header: "Qty", size: 70, meta: { num: true }, cell: ({ row: { original: { n } } }) => (n.depth ? n.qty : "") },
    { id: "ext", header: () => <Term k="Ext qty">Ext qty</Term>, size: 90, meta: { num: true }, cell: ({ row: { original: { n } } }) => (n.depth ? n.extQty.toLocaleString() : "") },
    { id: "ref", header: () => <Term k="Ref des">Ref des</Term>, size: 110, cell: ({ row }) => <span className="muted">{row.original.n.line?.refDes}</span> },
    { id: "unit", header: "Unit cost", size: 100, meta: { num: true }, cell: ({ row: { original: { n } } }) => money(rolledCost(s, n.item.id, null, memo)) },
    { id: "extc", header: "Ext cost", size: 100, meta: { num: true }, cell: ({ row: { original: { n } } }) => money(rolledCost(s, n.item.id, null, memo) * n.extQty) },
    {
      id: "flags",
      header: "Flags",
      size: 170,
      cell: ({ row: { original: { n, parentRev } } }) => {
        const w = lineWarning(parentRev, n.rev);
        return (
          <>
            {w && <span className={`flag ${w.level}`}>{w.text}</span>}{" "}
            <Flags flags={sourcingFlags(s, n.item.id).filter((f) => f.level === "error")} />
          </>
        );
      },
    },
  ];
  const flatColumns = [
    { id: "part", header: "Part number", size: 140, meta: { sticky: true }, accessorFn: (r) => r.item.number, cell: ({ row }) => <ItemLink id={row.original.item.id} /> },
    { id: "desc", header: "Description", size: 260, accessorFn: (r) => r.rev.description },
    { id: "rev", header: "Rev", size: 70, accessorFn: (r) => r.rev.rev },
    { id: "lc", header: "Lifecycle", size: 120, accessorFn: (r) => r.rev.lifecycle, cell: ({ getValue }) => <Lifecycle value={getValue()} /> },
    { id: "qty", header: "Total qty", size: 100, meta: { num: true }, accessorFn: (r) => r.qty, cell: ({ getValue }) => getValue().toLocaleString() },
    { id: "unit", header: "Unit cost", size: 100, meta: { num: true }, accessorFn: (r) => r.rev.cost, cell: ({ getValue }) => money(getValue()) },
    { id: "extc", header: "Ext cost", size: 100, meta: { num: true }, accessorFn: (r) => r.rev.cost * r.qty, cell: ({ getValue }) => money(getValue()) },
    { id: "flags", header: "Flags", size: 190, enableSorting: false, accessorFn: () => 0, cell: ({ row }) => <Flags flags={sourcingFlags(s, row.original.item.id)} /> },
  ];

  const selectedRow = view === "tree" ? rows.find((r) => r.path === selectedPath) || null : null;
  const selectedUnit = selectedRow ? rolledCost(s, selectedRow.n.item.id, null, memo) : 0;
  const selectedFlags = selectedRow ? sourcingFlags(s, selectedRow.n.item.id) : [];
  const selectedSources = selectedRow ? amlOf(s, selectedRow.n.item.id).length : 0;
  const selectedParents = selectedRow ? whereUsed(s, selectedRow.n.item.id).length : 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>BOM explorer</h1>
          <p className="muted">
            {currentRev(s, item.id).description}, Rev{" "}
            {currentRev(s, item.id).rev}.{" "}
            <Term k="Rolled-up cost">Rolled-up cost</Term> <b>{money(total)}</b>
            {issues ? (
              <>
                ,{" "}
                <span className="flag error">{issues} lifecycle problems</span>
              </>
            ) : (
              ""
            )}
            .
          </p>
        </div>
        <div className="actions">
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
              ? " · Parent assemblies shown for context"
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
                rowProps={(r) => {
                  const hasErr =
                    lineWarning(r.parentRev, r.n.rev)?.level === "error" ||
                    sourcingFlags(s, r.n.item.id).some((f) => f.level === "error");
                  return {
                    "data-hit": !!q && r.hit,
                    "aria-selected": selectedPath === r.path,
                    className: [
                      `lv${Math.min(r.n.depth, 3)}`,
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
                empty="No parts match. Clear the search to see the whole BOM."
              />
            ) : (
              <DataTable
                viewKey="bom-flat"
                label="Flattened BOM totals"
                data={flat}
                getRowId={(r) => r.item.id}
                columns={flatColumns}
                empty="No parts match."
              />
            )}
          </div>
          {selectedRow && (
            <aside className="bom-inspector" aria-label="Selected component details">
              <div className="bom-inspector-head">
                <div>
                  <h3>{selectedRow.n.item.number}</h3>
                  <small className="muted">
                    Rev {selectedRow.n.rev?.rev || "—"} · Level {selectedRow.n.depth}
                  </small>
                </div>
                <Button
                  variant="ghost"
                  className="plain small"
                  aria-label="Close inspector"
                  onClick={() => setSelectedPath(null)}
                >
                  <X size={15} />
                </Button>
              </div>
              <p style={{ margin: 0, fontWeight: 550 }}>
                {selectedRow.n.rev?.description}
              </p>
              <div className="flags">
                <Lifecycle value={selectedRow.n.rev?.lifecycle} />
                <Flags flags={selectedFlags} />
              </div>
              <dl>
                <dt>Qty per assembly</dt>
                <dd>{selectedRow.n.depth ? selectedRow.n.qty : "—"}</dd>
                <dt>Extended qty</dt>
                <dd>{selectedRow.n.depth ? selectedRow.n.extQty.toLocaleString() : "—"}</dd>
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
