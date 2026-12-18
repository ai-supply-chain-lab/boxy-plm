import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useState } from "react";
import { DataTable } from "../components/DataTable.jsx";
import { useStore } from "../lib/store.jsx";
import {
  ItemLink,
  Tabs,
  Select,
  Empty,
  CopyCsv,
  PageIntro,
  Term,
} from "../components/ui.jsx";
import { currentRev, sourcingFlags, canEdit, money } from "../lib/rules.js";

export default function Companies({ supplier = null }) {
  const { s, user, run } = useStore();
  const [tab, setTab] = useState(supplier ? "sup" : "mfr");
  const [open, setOpen] = useState(supplier);
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [type, setType] = useState("Distributor");

  const mfrRows = s.manufacturers.map((m) => {
    const parts = s.mfrParts
      .filter((p) => p.mfrId === m.id)
      .map((p) => ({ p, a: s.aml.find((a) => a.mfrPartId === p.id) }))
      .filter((x) => x.a);
    const solo = parts.filter((x) =>
      sourcingFlags(s, x.a.itemId).some((f) => f.text === "Single source"),
    ).length;
    return {
      m,
      parts,
      solo,
      eol: parts.filter((x) => x.p.lifecycle === "EOL").length,
    };
  });
  const supRows = s.suppliers.map((x) => {
    const offers = s.avl
      .filter((v) => v.supplierId === x.id)
      .map((v) => {
        const p = s.mfrParts.find((m) => m.id === v.mfrPartId);
        const a = s.aml.find((y) => y.mfrPartId === v.mfrPartId);
        return { v, p, itemId: a?.itemId };
      })
      .filter((o) => o.itemId);
    return {
      x,
      offers,
      onlySource: offers.filter(
        (o) =>
          s.avl.filter((v) =>
            s.aml.some(
              (a) => a.itemId === o.itemId && a.mfrPartId === v.mfrPartId,
            ),
          ).length === 1,
      ).length,
    };
  });
  const csv =
    tab === "mfr"
      ? [
          [
            "Manufacturer",
            "Country",
            "Parts approved",
            "Single-source parts",
            "EOL parts",
          ],
          ...mfrRows.map((r) => [
            r.m.name,
            r.m.country,
            r.parts.length,
            r.solo,
            r.eol,
          ]),
        ]
      : [
          ["Supplier", "Type", "Country", "Offers", "Only supplier for"],
          ...supRows.map((r) => [
            r.x.name,
            r.x.type,
            r.x.country,
            r.offers.length,
            r.onlySource,
          ]),
        ];

  const toggle = (id) => (
    <Button variant="outline" size="sm"
      className="ghost small"
      onClick={() => setOpen(open === id ? null : id)}
      aria-expanded={open === id}
      aria-controls={open === id ? "co-detail" : undefined}
    >
      {open === id ? "Hide parts" : "Show parts"}
    </Button>
  );
  const count = (n, tone) => (n ? <span className={"flag " + tone}>{n}</span> : <span className="muted">0</span>);
  const mfrColumns = [
    { id: "name", header: "Manufacturer", size: 220, accessorFn: (r) => r.m.name, cell: ({ getValue }) => <b>{getValue()}</b> },
    { id: "country", header: "Country", size: 130, accessorFn: (r) => r.m.country },
    { id: "parts", header: "Parts approved", size: 130, meta: { num: true }, accessorFn: (r) => r.parts.length },
    { id: "solo", header: () => <Term k="Single source">Single source</Term>, size: 130, meta: { num: true }, accessorFn: (r) => r.solo, cell: ({ getValue }) => count(getValue(), "warn") },
    { id: "eol", header: () => <Term k="EOL">EOL</Term>, size: 90, meta: { num: true }, accessorFn: (r) => r.eol, cell: ({ getValue }) => count(getValue(), "error") },
    { id: "act", header: () => <span className="sr">Actions</span>, size: 150, enableSorting: false, cell: ({ row }) => toggle(row.original.m.id) },
  ];
  const supColumns = [
    { id: "name", header: "Supplier", size: 220, accessorFn: (r) => r.x.name, cell: ({ getValue }) => <b>{getValue()}</b> },
    { id: "type", header: "Type", size: 170, accessorFn: (r) => r.x.type },
    { id: "country", header: "Country", size: 130, accessorFn: (r) => r.x.country },
    { id: "offers", header: "Offers", size: 100, meta: { num: true }, accessorFn: (r) => r.offers.length },
    { id: "only", header: "Only supplier for", size: 150, meta: { num: true }, accessorFn: (r) => r.onlySource, cell: ({ getValue }) => count(getValue(), "warn") },
    { id: "act", header: () => <span className="sr">Actions</span>, size: 150, enableSorting: false, cell: ({ row }) => toggle(row.original.x.id) },
  ];
  const openMfr = tab === "mfr" && mfrRows.find((r) => r.m.id === open);
  const openSup = tab === "sup" && supRows.find((r) => r.x.id === open);
  const openRow = openMfr
    ? { name: openMfr.m.name, list: openMfr.parts }
    : openSup
      ? { name: openSup.x.name, list: openSup.offers }
      : null;
  const soloItems = new Set(
    s.aml
      .map((a) => a.itemId)
      .filter((id) => sourcingFlags(s, id).some((f) => f.text === "Single source")),
  ).size;
  const eolParts = s.mfrParts.filter(
    (p) => p.lifecycle === "EOL" && s.aml.some((a) => a.mfrPartId === p.id),
  ).length;
  const finding =
    !soloItems && !eolParts
      ? "Every approved part has a second source and none is end of life."
      : [
          soloItems
            ? `${soloItems} ${soloItems === 1 ? "part depends" : "parts depend"} on a single manufacturer.`
            : "Every part has a second manufacturer.",
          eolParts
            ? `${eolParts} approved manufacturer ${eolParts === 1 ? "part is" : "parts are"} end of life.`
            : "None is end of life.",
        ].join(" ");

  return (
    <>
      <div className="page-head finding-head">
        <div>
          <h1>
            <span className="eyebrow">Manufacturers and suppliers</span>
            <span className="sr">: </span>
            <span className="finding">{finding}</span>
          </h1>
          <p className="muted asof">
            {s.manufacturers.length} manufacturers make our parts;{" "}
            {s.suppliers.length} suppliers sell them to us. Names after the big
            brands are invented.
          </p>
        </div>
        <div className="actions">
          <CopyCsv rows={csv} />
        </div>
      </div>
      <PageIntro
        id="companies"
        purpose={
          "Who makes our parts (manufacturers) and who sells them to us (suppliers)."
        }
        can={[
          "Show parts to see everything one company makes or sells for us.",
          "Watch the single source and EOL counts: those are supply risks.",
        ]}
      >
        <p>
          A <b>manufacturer</b> makes a part and gives it their own part number
          (the MPN). A <b>supplier</b> sells it to us: either the manufacturer
          directly or a distributor. On each item's Sourcing tab, the AML lists
          approved manufacturer parts and the AVL lists approved suppliers for
          each.
        </p>
        <p>
          <b>Single source</b> means only one manufacturer is approved for a
          part: if they have a problem, so do we. The ASICs and the custom
          thermal parts are single source here, which is normal for custom parts
          but should be watched.
        </p>
      </PageIntro>
      <Tabs
        tabs={[
          { key: "mfr", label: "Manufacturers", count: s.manufacturers.length },
          { key: "sup", label: "Suppliers", count: s.suppliers.length },
        ]}
        active={tab}
        onChange={(t) => {
          setTab(t);
          setOpen(null);
        }}
      />
      <DataTable
        key={tab}
        viewKey={tab === "mfr" ? "manufacturers" : "suppliers"}
        label={tab === "mfr" ? "Manufacturers" : "Suppliers"}
        data={tab === "mfr" ? mfrRows : [...supRows].sort((a, b) => Number(b.x.id === supplier) - Number(a.x.id === supplier))}
        getRowId={(r) => (tab === "mfr" ? r.m.id : r.x.id)}
        columns={tab === "mfr" ? mfrColumns : supColumns}
        rowProps={(r) => ((tab === "mfr" ? r.m.id : r.x.id) === open ? { className: "row-open" } : {})}
      />
      {openRow && (
        <section className="co-detail" id="co-detail" aria-labelledby="co-detail-title">
          <h2 id="co-detail-title">
            {tab === "mfr" ? "Approved parts from " : "Offers from "}
            {openRow.name}
          </h2>
          {openRow.list.length ? (
            <ul className="list">
              {tab === "mfr"
                ? openRow.list.map(({ p, a }) => (
                    <li key={p.id}>
                      <ItemLink id={a.itemId} />{" "}
                      <span className="mono">{p.mpn}</span>{" "}
                      {currentRev(s, a.itemId)?.description}{" "}
                      <span className="muted">
                        ({a.preference}, {p.lifecycle})
                      </span>
                    </li>
                  ))
                : openRow.list.map(({ v, p, itemId }) => (
                    <li key={v.id}>
                      <ItemLink id={itemId} />{" "}
                      <span className="mono">{p.mpn}</span>{" "}
                      {money(v.unitPrice)}, {v.leadTimeWeeks} wk, MOQ{" "}
                      {v.moq.toLocaleString()}
                    </li>
                  ))}
            </ul>
          ) : (
            <Empty>{tab === "mfr" ? "No approved parts." : "No offers."}</Empty>
          )}
        </section>
      )}
      {canEdit(user) && (
        <form
          className="card inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              run(
                "addCompany",
                {
                  kind: tab === "mfr" ? "manufacturer" : "supplier",
                  name,
                  country,
                  type,
                },
                "Added.",
              )
            ) {
              setName("");
              setCountry("");
            }
          }}
        >
          <b>Add {tab === "mfr" ? "manufacturer" : "supplier"}</b>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            aria-label="Name"
          />
          <Input
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            placeholder="Country"
            aria-label="Country"
          />
          {tab === "sup" && (
            <Select
              value={type}
              onChange={setType}
              options={["Distributor", "Direct", "Contract manufacturer"]}
            />
          )}
          <Button>Add</Button>
        </form>
      )}
    </>
  );
}
