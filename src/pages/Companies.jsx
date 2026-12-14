import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { Fragment, useState } from "react";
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

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Manufacturers and suppliers</h1>
          <p className="muted">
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
      <div className="card flush">
        {tab === "mfr" ? (
          <table className="stack">
            <thead>
              <tr>
                <th>Manufacturer</th>
                <th>Country</th>
                <th className="num">Parts approved</th>
                <th className="num">Single source</th>
                <th className="num">EOL</th>
                <th><span className="sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {mfrRows.map((r) => (
                <Fragment key={r.m.id}>
                  <tr>
                    <td>
                      <b>{r.m.name}</b>
                    </td>
                    <td>{r.m.country}</td>
                    <td className="num">{r.parts.length}</td>
                    <td className="num">
                      {r.solo ? <span className="flag warn">{r.solo}</span> : 0}
                    </td>
                    <td className="num">
                      {r.eol ? <span className="flag error">{r.eol}</span> : 0}
                    </td>
                    <td>
                      <Button variant="outline" size="sm"
                        className="ghost small"
                        onClick={() => setOpen(open === r.m.id ? null : r.m.id)}
                        aria-expanded={open === r.m.id}
                      >
                        {open === r.m.id ? "Hide parts" : "Show parts"}
                      </Button>
                    </td>
                  </tr>
                  {open === r.m.id && (
                    <tr key={r.m.id + "x"} className="sub">
                      <td colSpan="6">
                        {r.parts.length ? (
                          <ul className="list">
                            {r.parts.map(({ p, a }) => (
                              <li key={p.id}>
                                <ItemLink id={a.itemId} />{" "}
                                <span className="mono">{p.mpn}</span>{" "}
                                {currentRev(s, a.itemId)?.description}{" "}
                                <span className="muted">
                                  ({a.preference}, {p.lifecycle})
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <Empty>No approved parts.</Empty>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="stack">
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Type</th>
                <th>Country</th>
                <th className="num">Offers</th>
                <th className="num">Only supplier for</th>
                <th><span className="sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {[...supRows]
                .sort(
                  (a, b) =>
                    Number(b.x.id === supplier) - Number(a.x.id === supplier),
                )
                .map((r) => (
                  <Fragment key={r.x.id}>
                    <tr>
                      <td>
                        <b>{r.x.name}</b>
                      </td>
                      <td>{r.x.type}</td>
                      <td>{r.x.country}</td>
                      <td className="num">{r.offers.length}</td>
                      <td className="num">
                        {r.onlySource ? (
                          <span className="flag warn">{r.onlySource}</span>
                        ) : (
                          0
                        )}
                      </td>
                      <td>
                        <Button variant="outline" size="sm"
                          className="ghost small"
                          onClick={() =>
                            setOpen(open === r.x.id ? null : r.x.id)
                          }
                          aria-expanded={open === r.x.id}
                        >
                          {open === r.x.id ? "Hide parts" : "Show parts"}
                        </Button>
                      </td>
                    </tr>
                    {open === r.x.id && (
                      <tr key={r.x.id + "x"} className="sub">
                        <td colSpan="6">
                          {r.offers.length ? (
                            <ul className="list">
                              {r.offers.map(({ v, p, itemId }) => (
                                <li key={v.id}>
                                  <ItemLink id={itemId} />{" "}
                                  <span className="mono">{p.mpn}</span>{" "}
                                  {money(v.unitPrice)}, {v.leadTimeWeeks} wk,
                                  MOQ {v.moq.toLocaleString()}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <Empty>No offers.</Empty>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
            </tbody>
          </table>
        )}
      </div>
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
