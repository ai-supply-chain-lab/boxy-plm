import { ItemCustomFields } from "../components/CustomFields.jsx";
import { itemFields } from "../lib/fields.js";
import { Input } from "../components/kit/input";
import { PartFacts } from "./PartsData.jsx";
import { entryWarnings } from "../lib/review.js";
import { Button } from "../components/kit/button";
import { Compare } from "./Flow.jsx";
import { upload, ReplaceFile, VersionHistory, FileLink } from "./Workspace.jsx";
import { useState } from "react";
import { TitleBlock, RevBubble, Unbroken } from "../components/TitleBlock.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { multiPlant, plantName } from "../lib/plants.js";
import { useStore } from "../lib/store.jsx";
import {
  ItemLink,
  ChangeLink,
  Lifecycle,
  Status,
  RevStatus,
  Flags,
  Tabs,
  EditText,
  Select,
  PartPicker,
  Link,
  Empty,
  Field,
  go,
  Term,
  PageIntro,
  Icon,
  NotFound,
} from "../components/ui.jsx";
import {
  LIFECYCLES,
  categoryOf,
  itemById,
  revsOf,
  currentRev,
  pendingRev,
  revById,
  isEditableRev,
  bomOf,
  rolledCost,
  whereUsedTree,
  amlOf,
  avlOf,
  supplyPosition,
  lastTimeBuy,
  isPurchased,
  sourcingFlags,
  changesForItem,
  changeById,
  diffBom,
  diffAttrs,
  lineWarning,
  canEdit,
  money,
  shortDate,
  fileSize,
  parseBomCsv,
  nextRev,
  releasedRev,
  effectiveRev,
  scheduledRev,
  revStatus,
  plannedBuilds,
} from "../lib/rules.js";
import { SourceEdits } from "../components/SourceEdits.jsx";

const dayText = (iso) => (iso ? shortDate(iso + "T12:00:00") : "Not dated");
const needColumns = [
  { id: "p", header: "Product", size: 120, accessorFn: (r) => r.item?.number, cell: ({ row }) => <ItemLink id={row.original.item.id} /> },
  { id: "d", header: "Description", size: 260, accessorFn: (r) => r.rev?.description },
  { id: "bd", header: "Build date", size: 110, accessorFn: (r) => r.buildDate, cell: ({ getValue }) => dayText(getValue()) },
  { id: "nd", header: "Needed by", size: 110, accessorFn: (r) => r.date, cell: ({ getValue }) => dayText(getValue()) },
  { id: "b", header: "Still to build", size: 120, meta: { num: true }, accessorFn: (r) => r.builds, cell: ({ getValue }) => getValue().toLocaleString() },
  { id: "q", header: "Qty per product", size: 130, meta: { num: true }, accessorFn: (r) => r.per, cell: ({ getValue }) => getValue().toLocaleString() },
  { id: "c", header: "From assembly stock", size: 150, meta: { num: true }, accessorFn: (r) => r.covered, cell: ({ getValue }) => getValue() ? getValue().toLocaleString() : "" },
  { id: "n", header: "Need", size: 100, meta: { num: true }, accessorFn: (r) => r.need, cell: ({ getValue }) => getValue().toLocaleString() },
];
const madeColumns = [
  { id: "p", header: "Product", size: 120, accessorFn: (r) => r.product, cell: ({ getValue }) => <ItemLink id={getValue()} /> },
  { id: "bd", header: "Product build date", size: 150, accessorFn: (r) => r.buildDate, cell: ({ getValue }) => dayText(getValue()) },
  { id: "n", header: "Need", size: 90, meta: { num: true }, accessorFn: (r) => r.need, cell: ({ getValue }) => getValue().toLocaleString() },
  { id: "f", header: "From stock", size: 100, meta: { num: true }, accessorFn: (r) => r.fromStock, cell: ({ getValue }) => getValue().toLocaleString() },
  { id: "q", header: "To build", size: 90, meta: { num: true }, accessorFn: (r) => r.qty, cell: ({ getValue }) => <b>{getValue().toLocaleString()}</b> },
  { id: "s", header: "Start by", size: 110, accessorFn: (r) => r.start, cell: ({ getValue }) => dayText(getValue()) },
  { id: "d", header: "Ready by", size: 110, accessorFn: (r) => r.due, cell: ({ getValue }) => dayText(getValue()) },
];
/** Adds the plant in front of a table of demand or builds, when there is more than one. */
const withPlant = (s, columns) =>
  multiPlant(s)
    ? [{ id: "pl", header: "Plant", size: 120, accessorFn: (r) => plantName(s, r.plant) }, ...columns]
    : columns;
const count = (id, header, get, size = 105) => ({
  id, header, size, meta: { num: true }, accessorFn: get, cell: ({ getValue }) => getValue().toLocaleString(),
});
const siteColumns = [
  count("g", "Needed", (r) => r.gross),
  count("h", "On hand", (r) => r.onHand),
  count("o", "On order", (r) => r.onOrder),
  count("r", "Reserve", (r) => r.reserve),
  { id: "n", header: "Short", size: 105, meta: { num: true }, accessorFn: (r) => r.net, cell: ({ getValue }) => getValue() ? <b className="short">{getValue().toLocaleString()}</b> : <span className="muted">covered</span> },
  { id: "b", header: "Order by", size: 120, accessorFn: (r) => (r.net ? r.orderBy : ""), cell: ({ getValue }) => dayText(getValue()) },
];
const usedColumns = [
  { id: "lv", header: "Level", size: 80, accessorFn: (n) => n.depth, cell: ({ row }) => <span className="lvl" style={{ paddingLeft: row.original.depth * 16 }}>{row.original.depth + 1}</span> },
  { id: "p", header: "Part number", size: 130, accessorFn: (n) => n.item.number, cell: ({ row }) => <ItemLink id={row.original.item.id} /> },
  { id: "d", header: "Description", size: 260, accessorFn: (n) => n.rev.description },
  { id: "r", header: "Rev", size: 70, accessorFn: (n) => n.rev.rev },
  { id: "l", header: "Lifecycle", size: 130, accessorFn: (n) => n.rev.lifecycle, cell: ({ getValue }) => <Lifecycle value={getValue()} /> },
  { id: "q", header: "Qty per", size: 90, meta: { num: true }, accessorFn: (n) => n.qty },
  { id: "rd", header: "Ref des", size: 140, accessorFn: (n) => n.refDes },
];

export default function ItemDetail({ id }) {
  const { s, user } = useStore();
  const item = itemById(s, id);
  const [tab, setTab] = useState(() => {
    const t = sessionStorage.getItem("plm-item-tab");
    sessionStorage.removeItem("plm-item-tab");
    return t || "specs";
  });
  const [viewRevId, setViewRevId] = useState(() => {
    const v = sessionStorage.getItem("plm-view-rev");
    sessionStorage.removeItem("plm-view-rev");
    return v;
  });
  const [prevId, setPrevId] = useState(id);
  if (prevId !== id) {
    setPrevId(id);
    setViewRevId(null);
    setTab("specs");
  }

  if (!item)
    return (
      <NotFound
        what="Part"
        id={id}
        backTo="item"
        backLabel="Back to the part library"
        candidates={s.items.map((x) => ({
          id: x.id,
          label: currentRev(s, x.id)?.description || "",
        }))}
      />
    );

  const cur = currentRev(s, id);
  const pend = pendingRev(s, id);
  const rev =
    (viewRevId && revById(s, viewRevId)?.itemId === id
      ? revById(s, viewRevId)
      : null) || cur;
  const editable =
    isEditableRev(rev) &&
    canEdit(user) &&
    (rev.status !== "Pending" ||
      s.changes.find((c) => c.id === rev.ecoId)?.status === "Draft");
  const flags = sourcingFlags(s, id);
  const wu = whereUsedTree(s, id);
  const lines = bomOf(s, rev.id);
  const files = s.files.filter(
    (f) =>
      f.ownerType === "revision" && f.ownerId === rev.id && !f.supersededBy,
  );
  const changes = changesForItem(s, id);
  const allRevs = revsOf(s, id)
    .slice()
    .sort((a, b) => b.rev.localeCompare(a.rev));

  const tabs = [
    { key: "specs", label: "Specs" },
    { key: "bom", label: "BOM (what's inside)", count: lines.length },
    { key: "where", label: "Where-used", count: wu.length },
    {
      key: "sourcing",
      label: "Sourcing (AML/AVL)",
      count: amlOf(s, id).length,
    },
    { key: "supply", label: isPurchased(s, id) ? "Supply plan" : "Stock and builds" },
    { key: "files", label: "Files", count: files.length },
    { key: "changes", label: "Changes", count: changes.length },
    { key: "history", label: "History", count: allRevs.length },
  ];

  return (
    <>
      <p className="crumb tb-crumb">
        <Link to="items">Items</Link> / {item.category}
      </p>
      <TitleBlock
        label="Part title block"
        revLabel={<Term k="Rev">Rev</Term>}
        rev={<RevBubble letter={rev.rev} pending={isUnreleased(rev)} />}
        cells={[
          {
            key: "d",
            label: "Description",
            kind: "big",
            children: <h1><Unbroken text={rev.description} /></h1>,
          },
          {
            key: "pn",
            label: "Part number",
            kind: "code",
            children: <span className="pn-big">{item.number}</span>,
          },
          {
            key: "lc",
            label: <Term k="Lifecycle">Lifecycle</Term>,
            children: (
              <span className="tb-chips">
                <Lifecycle value={rev.lifecycle} />
                <Flags flags={flags} />
              </span>
            ),
          },
          { key: "cat", label: "Category", children: item.category },
          { key: "own", label: "Owner", children: item.owner },
        ]}
        bar={
          <>
            <div className="tb-bar-left">
              <label className="revpick">
                Viewing revision
                <select
                  value={rev.id}
                  onChange={(e) => setViewRevId(e.target.value)}
                  aria-label="Revision"
                >
                  {allRevs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.rev} · {revStatus(s, r).text}
                    </option>
                  ))}
                </select>
              </label>
              <RevStatus rev={rev} />
            </div>
            <div className="tb-bar-actions">
              <Link to={`bom-${id}`} className="tb-quiet">
                BOM explorer
              </Link>
              {user.role !== "Viewer" && (
                <Button
                  variant="outline"
                  className={bannerHasPrimary(rev, pend, user) ? "tb-quiet" : "tb-primary"}
                  onClick={() => {
                    sessionStorage.setItem("plm-new-affected", id);
                    go("new-ecr");
                  }}
                >
                  Raise ECR
                </Button>
              )}
            </div>
          </>
        }
      >
        <RevBanner rev={rev} pend={pend} itemId={id} onView={setViewRevId} />
      </TitleBlock>
      <RevisionPrint revs={allRevs} />

      <PageIntro
        id="item"
        purpose={
          <>
            One <Term k="Item">item</Term> and everything PLM knows about it.
            The number never changes; the <Term k="Rev">revision letter</Term>{" "}
            goes up each time an approved change alters it.
          </>
        }
        can={[
          "Use the tabs to see its specs, what is inside it (BOM), what uses it (where-used), who makes it (sourcing), files and history.",
          "Hover any dotted word for a plain explanation.",
          "Raise a change request (ECR) if you think something is wrong.",
        ]}
      />

      <PlanningStrip
        item={item}
        rev={cur}
        flags={flags}
        usedIn={wu.length}
        openChanges={changes.filter(
          (c) => !["Released", "Closed", "Cancelled"].includes(c.status),
        )}
        onTab={setTab}
      />

      <Tabs tabs={tabs} active={tab} onChange={setTab}>
        <p className="tabhelp">
          {tab === "supply" && !isPurchased(s, id)
            ? "Units in stock, and what the build plan still has to build after using them."
            : TAB_HELP[tab]}
        </p>
        <div className="card">
          {tab === "specs" && (
            <Specs item={item} rev={rev} editable={editable} />
          )}
          {tab === "bom" && <Bom rev={rev} lines={lines} editable={editable} />}
          {tab === "where" && <WhereUsed nodes={wu} />}
          {tab === "sourcing" && <Sourcing item={item} />}
          {tab === "supply" &&
            (isPurchased(s, id) ? <SupplyTab item={item} /> : <MadeTab item={item} />)}
          {tab === "files" && (
            <Files rev={rev} files={files} editable={editable} />
          )}
          {tab === "changes" && <ChangesTab changes={changes} itemId={id} />}
          {tab === "history" && <History item={item} revs={allRevs} />}
        </div>
      </Tabs>
    </>
  );
}

const TAB_HELP = {
  specs:
    "The facts about this revision: description, lifecycle, cost and technical attributes.",
  bom: "What goes inside this item, one level down. Each line is a part and how many are used.",
  where:
    "Every product that uses this item. Check this before changing anything: they all feel the change.",
  sourcing:
    "Which manufacturers are approved to make this part (AML) and which suppliers we may buy from (AVL).",
  supply:
    "Demand from the build plan against stock and open orders, and what to buy to cover the gap.",
  files: "Drawings, datasheets and other documents attached to this revision.",
  changes: "Every change request and change order that touched this item.",
  history:
    "All revisions of this item, and a side-by-side comparison of any two.",
};

function PlanningStrip({ item, rev, flags, usedIn, openChanges, onTab }) {
  const { s } = useStore();
  const aml = amlOf(s, item.id);
  const offers = aml.flatMap((a) => avlOf(s, a.part.id));
  const leads = offers.map((o) => o.leadTimeWeeks);
  const eol = flags.some((f) => f.text === "Manufacturer EOL");
  let advice = null;
  if (rev.lifecycle === "Obsolete")
    advice = "Stop ordering. Nothing should be built with this part.";
  else if (eol && usedIn > 0)
    advice =
      "The manufacturer is stopping this part and products still use it. Size a last-time buy and push for a replacement.";
  else if (eol)
    advice =
      "The manufacturer is stopping this part. Nothing uses it, so no action is needed.";
  else if (rev.lifecycle === "Not for New Design")
    advice =
      "Keep buying for existing products only. Stop ordering once its replacement is released and the stock plan is agreed.";
  else if (rev.lifecycle === "In Design")
    advice = "Not released yet. Do not place volume orders.";
  const facts = [];
  if (offers.length) {
    facts.push([
      "Supplier lead time",
      Math.min(...leads) === Math.max(...leads)
        ? `${leads[0]} wk`
        : `${Math.min(...leads)} to ${Math.max(...leads)} wk`,
      "sourcing",
    ]);
    facts.push([
      <Term k="MOQ">Smallest MOQ</Term>,
      Math.min(...offers.map((o) => o.moq)).toLocaleString(),
      "sourcing",
    ]);
  } else if (rev.leadTimeWeeks)
    facts.push(["Lead time", `${rev.leadTimeWeeks} wk`, "specs"]);
  if (aml.length)
    facts.push(["Approved manufacturers", aml.length, "sourcing"]);
  const pos = isPurchased(s, item.id) ? supplyPosition(s, item.id) : null;
  const ltb = lastTimeBuy(s, item.id);
  if (pos) {
    facts.push([
      <Term k="On hand">On hand</Term>,
      pos.onHand.toLocaleString(),
      "supply",
    ]);
    facts.push([
      <Term k="Net shortage">Net shortage</Term>,
      pos.net ? pos.net.toLocaleString() : "covered",
      "supply",
    ]);
  }
  if (ltb && !ltb.passed)
    facts.push([
      <Term k="Last-time buy">Last buy by</Term>,
      `${shortDate(ltb.date + "T12:00:00")} (${ltb.days} days)`,
      "supply",
    ]);
  facts.push([
    "Used in",
    `${usedIn} ${usedIn === 1 ? "parent" : "parents"}`,
    "where",
  ]);
  facts.push(["Open changes", openChanges.length, "changes"]);
  return (
    <section className="planstrip" aria-label="For planning">
      <h2>For planning</h2>
      <dl>
        {facts.map(([k, v, tab], i) => (
          <div key={i}>
            <dt>{k}</dt>
            <dd>
              <Button className="linkish" onClick={() => onTab(tab)}>
                {v}
              </Button>
            </dd>
          </div>
        ))}
      </dl>
      {advice && (
        <p className="advice">
          <Icon name={eol && usedIn > 0 ? "alert" : "info"} /> {advice}
        </p>
      )}
    </section>
  );
}

/** Stock of something we build ourselves, and the builds the plan still needs after using it. */
function MadeTab({ item }) {
  const { s, user, run } = useStore();
  const st = s.stock[item.id] || { onHand: 0, onOrder: 0 };
  const builds = plannedBuilds(s, item.id);
  const canPlan = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const save = (patch) =>
    run("setStock", { itemId: item.id, patch }, "Stock updated. Part shortages recalculated.");
  return (
    <>
      <h3>1. What we have</h3>
      <p className="muted">
        Units already built and on the shelf are used before the plan builds more, so they also lower
        the need for every part inside. Finished products on the build plan are not reduced: the build
        plan already says how many are still to build.
      </p>
      <div className="calc">
        {[
          ["onHand", "On hand"],
          ["safety", "Safety stock"],
          ["service", "Service reserve"],
        ].map(([k, label]) => (
          <div key={k}>
            <span>{label}</span>
            <EditText
              type="number"
              value={st[k] || 0}
              disabled={!canPlan}
              onSave={(v) => save({ [k]: v })}
              ariaLabel={label}
            />
          </div>
        ))}
      </div>
      <h3>2. What the plan still builds</h3>
      {builds.length ? (
        <DataTable
          inline
          label="Planned builds"
          data={builds}
          getRowId={(r, i) => String(i)}
          columns={withPlant(s, madeColumns)}
        />
      ) : (
        <Empty>No product on the build plan uses this item. Nothing needs to be built.</Empty>
      )}
      <p className="muted small">
        Start by is the ready date less the build time on the Specs tab. Parts have to be on hand by
        then.
      </p>
    </>
  );
}

function SupplyTab({ item }) {
  const { s, user, run } = useStore();
  const p = supplyPosition(s, item.id);
  const ltb = lastTimeBuy(s, item.id);
  const canPlan = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const save = (patch) =>
    run("setStock", { itemId: item.id, patch }, "Stock updated.");
  return (
    <>
      {ltb && !ltb.passed && (
        <div className="banner edit">
          <Icon name="clock" size={20} />
          <div>
            <b>
              Last-time buy closes {shortDate(ltb.date + "T12:00:00")}, in{" "}
              {ltb.days} days.
            </b>{" "}
            After that the manufacturer takes no more orders for {ltb.mpn}. The
            buy below has to cover everything still to be built with this part
            {p.lead
              ? `, and with a ${p.lead} week lead time the order cannot wait`
              : ""}
            .
          </div>
        </div>
      )}
      {ltb?.passed && (
        <div className="banner quiet">
          <Icon name="clock" size={20} />
          <div>
            <b>
              The last-time buy closed on {shortDate(ltb.date + "T12:00:00")}.
            </b>{" "}
            No more can be ordered from the manufacturer. What is on hand is all
            there is.
          </div>
        </div>
      )}

      <h3>1. What the build plan needs</h3>
      {p.byProduct.length ? (
        <DataTable
          inline
          label="What the build plan needs"
          data={p.byProduct}
          getRowId={(r, i) => (r.item?.id || "") + i}
          columns={withPlant(s, needColumns)}
          footer={
            <tr>
              <td colSpan={multiPlant(s) ? 8 : 7}>
                <Term k="Gross requirement">Gross requirement</Term>
              </td>
              <td className="num">{p.gross.toLocaleString()}</td>
            </tr>
          }
        />
      ) : (
        <Empty>
          No product on the build plan uses this part with the BOMs released
          today. Nothing needs to be bought.
        </Empty>
      )}
      <p className="muted small">
        Build quantities come from the <Link to="supply">Supply plan</Link>{" "}
        page. Quantities per product come from the released BOMs. Needed by is earlier than the build
        date, because the assemblies in between have to be built first.
      </p>

      <h3>2. What we have, and what to buy</h3>
      <p>
        Selected offer · {p.offer?.supplier.name || "No offer"} · Pack {p.pack}{" "}
        · Receipt{" "}
        {s.stock[item.id]?.deliveries
          ? "See receipt schedule"
          : s.stock[item.id]?.eta || "no date"}{" "}
        · <a href={"#scenario/" + item.id}>Compare options</a>
      </p>
      <div className="calc">
        <div>
          <span>
            <Term k="Gross requirement">Gross requirement</Term>
          </span>
          <b>{p.gross.toLocaleString()}</b>
        </div>
        <div>
          <span>
            less <Term k="On hand">on hand</Term>
          </span>
          <EditText
            type="number"
            value={p.onHand}
            disabled={!canPlan}
            onSave={(v) => save({ onHand: v })}
            ariaLabel="On hand"
          />
        </div>
        <div>
          <span>
            less <Term k="On order">on order</Term>
            {p.unconfirmed > 0 && `, ${(p.onOrder - p.unconfirmed).toLocaleString()} of it counted`}
          </span>
          <EditText
            type="number"
            value={p.onOrder}
            disabled={!canPlan || !!s.stock[item.id]?.deliveries}
            onSave={(v) => save({ onOrder: v })}
            ariaLabel="On order"
          />
        </div>
        <div className="sum">
          <span>
            <Term k="Net shortage">Net shortage</Term>
          </span>
          <b className={p.net ? "short" : ""}>
            {p.net ? p.net.toLocaleString() : "covered"}
          </b>
        </div>
        <div>
          <span>
            minimum <Term k="MOQ">MOQ</Term> of {p.moq.toLocaleString()}
          </span>
          <b>{p.buy ? p.buy.toLocaleString() : 0}</b>
        </div>
      </div>
      {p.plants?.length > 1 && (
        <>
          <p className="muted">
            The shortage is worked out at each plant and then added up, because stock at one plant does not cover another.
          </p>
          <DataTable
            inline
            label="Position by plant"
            data={p.plants.filter((x) => x.gross || x.onHand || x.onOrder)}
            getRowId={(r) => r.plant}
            columns={withPlant(s, siteColumns)}
          />
        </>
      )}
      {p.unconfirmed > 0 && (
        <div className="banner edit">
          <Icon name="clock" size={20} />
          <div>
            <b>{p.unconfirmed.toLocaleString()} units on order are not counted.</b>{" "}
            {p.chase
              .map((r) => `${r.line || "Open order"}: ${r.qty.toLocaleString()}, ${r.why === "Overdue" ? "overdue since " + dayText(r.date) : "no arrival date"}`)
              .join(". ")}
            . Confirm the arrival with the supplier, then load the date on{" "}
            <Link to="exchange">Import supply data</Link>.
          </div>
        </div>
      )}
      {p.onTheWay > 0 && (
        <p className="muted">
          {p.onTheWay.toLocaleString()} units you already ordered arrive after the first gap on{" "}
          {dayText(p.firstGap)}. The buy below leaves them out, so ask the supplier to expedite.
        </p>
      )}
      <p className={`verdict ${p.buy || p.blocked ? "do" : ""}`}>
        {p.blocked ? (
          <>
            <Icon name="alert" />{" "}
            <span>
              <b>{p.uncovered.toLocaleString()} units have no approved source.</b> {p.blocked}. Approve
              an alternate or redesign before the plan needs them.
            </span>
          </>
        ) : p.buy ? (
          <>
            <Icon name="arrow" />{" "}
            <span>
              <b>Buy {p.buy.toLocaleString()}.</b>{" "}
              {p.buy > p.net
                ? `That is ${(p.buy - p.net).toLocaleString()} more than the shortage, because the supplier sells in lots of ${p.pack.toLocaleString()}.`
                : "That matches the shortage exactly."}
              {p.lead ? ` Selected supplier lead time: ${p.lead} weeks.` : ""}
            </span>
          </>
        ) : p.net ? (
          <>
            <Icon name="clock" />{" "}
            <span>
              <b>Nothing more to buy, but {p.net.toLocaleString()} arrive too late.</b> Expedite the
              open order.
            </span>
          </>
        ) : (
          <>
            <Icon name="check" />{" "}
            <span>
              <b>Nothing to buy.</b>{" "}
              {p.surplus
                ? `Stock and open orders cover the plan with ${p.surplus.toLocaleString()} to spare.${p.gross === 0 && p.surplus ? " With no demand left, that surplus is at risk of becoming excess." : ""}`
                : "Stock and open orders cover the plan exactly."}
            </span>
          </>
        )}
      </p>
    </>
  );
}

/** Not released yet: pending in an ECO, or a working draft. Drawn with a dashed circle. */
const isUnreleased = (r) => r.status === "Pending" || r.status === "Working";

/** True when the lock bar under the title block carries the page's amber action. */
function bannerHasPrimary(rev, pend, user) {
  if (rev.status === "Pending") return true;
  if (rev.status === "Released" && !pend) return canEdit(user);
  if (rev.status === "Working") return canEdit(user);
  return false;
}

function RevBanner({ rev, pend, itemId, onView }) {
  const { s, user } = useStore();
  const next = scheduledRev(s, itemId),
    inUse = effectiveRev(s, itemId);
  const startEco = () => {
    sessionStorage.setItem("plm-new-affected", itemId);
    go("new-eco");
  };
  if (next && inUse && (rev.id === next.id || rev.id === inUse.id)) {
    const other = rev.id === next.id ? inUse : next;
    return (
      <div className="banner info">
        <Icon name="clock" size={20} />
        <div>
          <b>
            Rev {inUse.rev} is in use until {dayText(next.effective)}. Rev {next.rev} takes over then.
          </b>{" "}
          Both are released and locked. Builds dated before the change use Rev {inUse.rev}. Later
          builds, and the parts bought for them, use Rev {next.rev}.
          {pend && (
            <>
              {" "}
              A further Rev {pend.rev} is pending in <ChangeLink id={pend.ecoId} />.
            </>
          )}
        </div>
        <Button variant="outline" className="tb-quiet" onClick={() => onView(other.id)}>
          View Rev {other.rev}
        </Button>
      </div>
    );
  }
  if (rev.status === "Released" && pend)
    return (
      <div className="banner info">
        <Icon name="info" size={20} />
        <div>
          <b>A new revision is being prepared.</b> Rev {pend.rev} is pending in{" "}
          <ChangeLink id={pend.ecoId} />. Rev {rev.rev} stays in use until that
          change is released.
        </div>
        <Button variant="outline" className="tb-quiet" onClick={() => onView(pend.id)}>
          View pending Rev {pend.rev}
        </Button>
      </div>
    );
  if (rev.status === "Released")
    return (
      <div className="banner quiet">
        <Icon name="lock" size={20} />
        <div>
          <b>Rev {rev.rev} is in use and locked.</b> To change this part, start
          a change order (ECO). It makes a copy at Rev{" "}
          {nextRev(rev.rev, s.revisionScheme)} for you to edit.
        </div>
        {canEdit(user) && (
          <Button variant="outline" className="tb-primary" onClick={startEco}>
            Start an ECO for this part
          </Button>
        )}
      </div>
    );
  if (rev.status === "Pending")
    return (
      <div className="banner edit">
        <Icon name="pencil" size={20} />
        <div>
          <b>Pending Rev {rev.rev}.</b> It belongs to{" "}
          <ChangeLink id={rev.ecoId} />. Edits here do not affect production
          until that ECO is released.
          {!canEdit(user) && " Switch to an Engineer to edit."}
        </div>
        <Link to={`change-${rev.ecoId}`} className="btn tb-primary">
          Back to {rev.ecoId}
        </Link>
      </div>
    );
  if (rev.status === "Working")
    return (
      <div className="banner edit">
        <Icon name="pencil" size={20} />
        <div>
          <b>New part, not yet released.</b> Rev {rev.rev} is a working draft:
          edit it freely. To make it official, add it to an ECO.
        </div>
        {canEdit(user) && (
          <Button variant="outline" className="tb-primary" onClick={startEco}>
            Release it through an ECO
          </Button>
        )}
      </div>
    );
  return (
    <div className="banner quiet">
      <Icon name="clock" size={20} />
      <div>
        <b>Rev {rev.rev} is history.</b> A later revision replaced it.
        Read-only.
      </div>
    </div>
  );
}

function Specs({ item, rev, editable }) {
  const { s, run } = useStore();
  const save = (patch) => run("updateRev", { revId: rev.id, patch });
  const fields = [
    ...new Set([
      ...categoryOf(item.category).fields,
      ...Object.keys(rev.attrs || {}),
    ]),
  ].filter((k) => !itemFields(s, item.category).some((f) => f.name === k));
  const [newKey, setNewKey] = useState("");
  return (
    <>
      <div className="specs">
        <Field label="Description">
          <EditText
            value={rev.description}
            disabled={!editable}
            onSave={(v) => save({ description: v })}
            ariaLabel="Description"
          />
        </Field>
        <Field label={<Term k="Lifecycle">Lifecycle state</Term>}>
          {editable ? (
            <Select
              value={rev.lifecycle}
              onChange={(v) => save({ lifecycle: v })}
              options={LIFECYCLES}
            />
          ) : (
            <span>
              <Lifecycle value={rev.lifecycle} />
            </span>
          )}
        </Field>
        <Field label="Unit cost (USD)">
          <EditText
            type="number"
            value={rev.cost}
            disabled={!editable}
            onSave={(v) => save({ cost: v })}
            ariaLabel="Unit cost"
          />
        </Field>
        <Field label="Unit of measure">
          <EditText
            value={rev.uom}
            disabled={!editable}
            onSave={(v) => save({ uom: v })}
            ariaLabel="Unit"
          />
        </Field>
        <Field label="Lead time (weeks)">
          <EditText
            type="number"
            value={rev.leadTimeWeeks}
            disabled={!editable}
            onSave={(v) => save({ leadTimeWeeks: v })}
            ariaLabel="Lead time"
          />
        </Field>
        <Field label="Category">
          <span className="ro">{item.category}</span>
        </Field>
        {fields.map((k) => (
          <Field key={k} label={k}>
            <EditText
              value={rev.attrs?.[k] ?? ""}
              disabled={!editable}
              onSave={(v) => save({ attrs: { ...rev.attrs, [k]: v } })}
              ariaLabel={k}
            />
          </Field>
        ))}
        <ItemCustomFields category={item.category} attrs={rev.attrs} editable={editable} onChange={(attrs) => save({ attrs })} />
      </div>
      {editable && (
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (newKey.trim()) {
              save({ attrs: { ...rev.attrs, [newKey.trim()]: "" } });
              setNewKey("");
            }
          }}
        >
          <Input
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder="New attribute name, e.g. voltage"
            aria-label="New attribute name"
          />
          <Button variant="outline" className="ghost">Add attribute</Button>
        </form>
      )}
      {rev.releasedAt && (
        <p className="muted">
          Released {shortDate(rev.releasedAt)} by {rev.releasedBy}
          {rev.ecoId ? (
            <>
              {" "}
              through <ChangeLink id={rev.ecoId} />
            </>
          ) : (
            ""
          )}
          .
        </p>
      )}
    </>
  );
}

function Bom({ rev, lines, editable }) {
  const { s, run, notify } = useStore();
  const [csv, setCsv] = useState("");
  const [showCsv, setShowCsv] = useState(false);
  const [mapping, map] = useState(null),
    [merge, setMerge] = useState(false);
  const header = csv.trim().split(/\r?\n/)[0] || "";
  const columns = header.split(header.includes("\t") ? "\t" : ",");
  const [choices,resolve]=useState({})
  const parsed = parseBomCsv(s, csv, mapping);
  const mismatch=x=>x.cadRevision&&x.cadRevision!==currentRev(s,x.childItemId)?.rev
  const selected=parsed.lines.filter(x=>choices[x.childItemId]!=="skip").map(x=>choices[x.childItemId]==="plm"?{...x,useRevision:currentRev(s,x.childItemId)?.rev}:x)
  const unresolved=selected.some(x=>mismatch(x)&&!x.useRevision)
  const changeMap=v=>{resolve({});map(v)}
  const matches = selected.filter((x) =>
    lines.some((l) => l.childItemId === x.childItemId),
  );
  const total = rolledCost(s, rev.itemId, rev.id);
  const importCsv = () => {
    const ls=selected,errors=parsed.errors;
    if (errors.length) {
      notify(errors.join(" "), "error");
      return;
    }
    if (
      !run(
        "importLines",
        { revId: rev.id, lines: ls, merge },
        "Imported " + ls.length + " lines.",
      )
    )
      return;
    resolve({});setCsv("");
    map(null);
    setMerge(false);
    setShowCsv(false);
  };
  if (!lines.length && !editable)
    return (
      <Empty>This item has no BOM. It is bought or made as one piece.</Empty>
    );
  return (
    <>
      <div className="row-between">
        <p className="muted">
          Single level. <Term k="Rolled-up cost">Rolled-up cost</Term> of Rev{" "}
          {rev.rev}: <b>{money(total)}</b>.{" "}
          <Link to={`bom-${rev.itemId}`}>See all levels</Link> · <Link to={`cad/${rev.itemId}`}>Import from CAD</Link>
        </p>
        {editable && (
          <Button variant="outline" className="ghost" onClick={() => setShowCsv(!showCsv)}>
            Paste CSV
          </Button>
        )}
      </div>
      {showCsv && (
        <div className="csvbox">
          <p>
            Altium or SOLIDWORKS · Export a flat CSV or TSV with Part Number or
            MPN, Quantity and optional Designator. Use one assembly level per
            import.
          </p>
          <textarea
            rows="4"
            value={csv}
            onChange={(e) => {resolve({});setCsv(e.target.value)}}
            placeholder={"part number, qty, ref des\n340-00501, 10, C1-C10"}
            aria-label="BOM CSV"
          />
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            aria-label="Choose BOM CSV"
            onChange={async (e) => {
              const f = e.target.files[0];
              if (f) {
                changeMap(null);
                setMerge(false);
                setCsv(await f.text());
              }
            }}
          />
          {csv && (
            <div>
              <label>
                <input
                  type="checkbox"
                  checked={!!mapping}
                  onChange={(e) =>
                    changeMap(
                      e.target.checked
                        ? { part: 0, quantity: 1, ref: -1,revision:-1 }
                        : null,
                    )
                  }
                />{" "}
                Map CAD headers
              </label>
              {mapping && (
                <div className="inline">
                  {["part", "quantity", "ref","revision"].map((k) => (
                    <label key={k}>
                      {k}
                      <select
                        value={mapping[k]}
                        onChange={(e) =>
                          changeMap({ ...mapping, [k]: +e.target.value })
                        }
                      >
                        {["ref","revision"].includes(k) && (
                          <option value="-1">Not supplied</option>
                        )}
                        {columns.map((h, i) => (
                          <option key={i} value={i}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              <p>
                {parsed.lines.length} parsed · {matches.length} existing ·{" "}
                {parsed.errors.join(" ")}
              </p>
              {matches.length > 0 && (
                <label>
                  <input
                    type="checkbox"
                    checked={merge}
                    onChange={(e) => setMerge(e.target.checked)}
                  />{" "}
                  Update matching quantities and references. Unlisted lines stay
                  unchanged.
                </label>
              )}
              <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll flowtable">
                <table>
                  <thead>
                    <tr>
                      <th>Part</th>
                      <th>CAD → PLM revision</th><th>Resolution</th><th>Existing qty</th>
                      <th>Import qty</th>
                      <th>References</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.lines.map((x) => (
                      <tr key={x.childItemId}>
                        <td>
                          {x.childItemId}
                          <EntryRisk id={x.childItemId} />
                        </td>
                        <td>
                          {x.cadRevision||"—"} → {currentRev(s,x.childItemId)?.rev||"—"} {mismatch(x)?"· Conflict":""}
                        </td><td><select aria-label={"Resolve "+x.childItemId} value={choices[x.childItemId]||""} onChange={e=>resolve({...choices,[x.childItemId]:e.target.value})}><option value="">{mismatch(x)?"Choose…":"Import"}</option>{mismatch(x)&&<option value="plm">Use PLM revision</option>}<option value="skip">Skip row</option></select></td><td>
                          {lines.find((l) => l.childItemId === x.childItemId)
                            ?.qty ?? "New"}
                        </td>
                        <td>{x.qty}</td>
                        <td>{x.refDes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <Button
            disabled={unresolved||!selected.length||!!parsed.errors.length || (!merge && matches.length > 0)}
            onClick={importCsv}
          >
            Import lines
          </Button>
        </div>
      )}
      <table className="stack">
        <thead>
          <tr>
            <th className="num">Find</th>
            <th>Part number</th>
            <th>Description</th>
            <th>Rev</th>
            <th>Lifecycle</th>
            <th className="num">Qty</th>
            <th>
              <Term k="Ref des">Ref des</Term>
            </th>
            <th>Check</th>
            {editable && <th><span className="sr">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const cr = currentRev(s, l.childItemId);
            const w = lineWarning(rev, cr);
            return (
              <tr key={l.id}>
                <td className="num">{l.find}</td>
                <td>
                  <ItemLink id={l.childItemId} />
                </td>
                <td>{cr?.description}</td>
                <td>{cr?.rev}</td>
                <td>
                  <Lifecycle value={cr?.lifecycle} />
                </td>
                <td className="num">
                  {editable ? (
                    <EditText
                      type="number"
                      value={l.qty}
                      onSave={(v) =>
                        run("updateBomLine", {
                          lineId: l.id,
                          patch: { qty: v },
                        })
                      }
                      ariaLabel="Quantity"
                    />
                  ) : (
                    l.qty
                  )}
                </td>
                <td>
                  {editable ? (
                    <EditText
                      value={l.refDes}
                      onSave={(v) =>
                        run("updateBomLine", {
                          lineId: l.id,
                          patch: { refDes: v },
                        })
                      }
                      ariaLabel="Reference designators"
                    />
                  ) : (
                    l.refDes
                  )}
                </td>
                <td>
                  {w && <span className={`flag ${w.level}`}>{w.text}</span>}
                  {editable && <EntryRisk id={l.childItemId} />}
                </td>
                {editable && (
                  <td className="nowrap">
                    <ReplaceButton line={l} />
                    <Button variant="outline" size="sm"
                      className="ghost small"
                      onClick={() =>
                        run(
                          "removeBomLine",
                          { lineId: l.id },
                          `Removed ${l.childItemId}.`,
                        )
                      }
                      aria-label={`Remove ${l.childItemId}`}
                    >
                      Remove
                    </Button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {editable && (
        <AddLine rev={rev} exclude={lines.map((l) => l.childItemId)} />
      )}
    </>
  );
}

function ReplaceButton({ line }) {
  const { run } = useStore();
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button variant="outline" size="sm" className="ghost small" onClick={() => setOpen(true)}>
        Replace
      </Button>
    );
  return (
    <span className="replace">
      <PartPicker
        warnings={(id) => <EntryRisk id={id} />}
        placeholder="Replace with..."
        exclude={[line.childItemId]}
        onPick={(pid) => {
          run(
            "updateBomLine",
            { lineId: line.id, patch: { childItemId: pid } },
            `Replaced ${line.childItemId} with ${pid}.`,
          );
          setOpen(false);
        }}
      />
      <Button variant="outline" size="sm" className="ghost small" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </span>
  );
}

function EntryRisk({ id }) {
  const { s } = useStore();
  const flags = entryWarnings(s, id);
  if (!flags.length) return null;
  return (
    <span className="entry-risk">
      {flags.map((f) => (
        <span className={"flag " + f.level} key={f.text}>
          {f.text}
        </span>
      ))}
    </span>
  );
}

function AddLine({ rev, exclude }) {
  const { run } = useStore();
  const [qty, setQty] = useState(1);
  const [ref, setRef] = useState("");
  return (
    <div className="addline">
      <b>Add a line</b>
      <Input
        type="number"
        min="0"
        value={qty}
        onChange={(e) => setQty(e.target.value)}
        aria-label="Quantity"
        className="qty"
      />
      <Input
        value={ref}
        onChange={(e) => setRef(e.target.value)}
        placeholder="Ref des"
        aria-label="Reference designators"
        className="ref"
      />
      <PartPicker
        warnings={(id) => <EntryRisk id={id} />}
        exclude={[rev.itemId, ...exclude]}
        onPick={(pid) =>
          run(
            "addBomLine",
            { revId: rev.id, childItemId: pid, qty, refDes: ref },
            `Added ${pid}.`,
          )
        }
      />
    </div>
  );
}

function WhereUsed({ nodes }) {
  const { s } = useStore();
  if (!nodes.length)
    return (
      <Empty>
        Nothing uses this item. It is a top-level product, or not yet placed on
        any BOM.
      </Empty>
    );
  const rows = [];
  const walk = (ns) =>
    ns.forEach((n) => {
      rows.push(n);
      walk(n.parents);
    });
  walk(nodes);
  return (
    <>
      <p className="muted">
        Read from the bottom up: level 1 uses this item directly, level 2 uses
        level 1, and so on. Every product listed would feel a change to this
        part.
      </p>
      <DataTable
        inline
        label="Where used"
        data={rows}
        getRowId={(n, i) => String(i)}
        columns={usedColumns}
      />
      <p className="muted">
        {s.items.length} items checked. Where-used is computed live from the
        BOMs, so it is never out of date.
      </p>
    </>
  );
}

function Sourcing({ item }) {
  const { s, user, run } = useStore();
  const list = amlOf(s, item.id);
  // Once an item is released its approved sources change only through a draft ECO.
  const released = !!releasedRev(s, item.id),
    pend = pendingRev(s, item.id),
    eco = released && pend ? changeById(s, pend.ecoId) : null;
  const edit = canEdit(user),
    listEdit = edit && (!released || eco?.status === "Draft");
  const added = eco ? `Added to ${eco.id}. It takes effect on release.` : "Added to AML.",
    removed = eco ? `Removal added to ${eco.id}. It takes effect on release.` : "Removed from AML.";
  const [mfrId, setMfrId] = useState(s.manufacturers[0]?.id);
  const [mpn, setMpn] = useState("");
  const [pref, setPref] = useState("Alternate");
  if (categoryOf(item.category).make && !list.length)
    return (
      <Empty>
        {item.category} items are made or written in-house, so they have no
        approved manufacturers.
      </Empty>
    );
  return (
    <>
      <p className="muted">
        <b>AML</b> (approved manufacturer list): which real-world parts may be
        used for {item.number}. <b>AVL</b> (approved vendor list): who we may
        buy each one from.
      </p>
      {released && edit && !listEdit && (
        <div className="banner quiet">
          <Icon name="lock" size={20} />
          <div>
            <b>The approved manufacturers are locked.</b>{" "}
            {eco ? (
              <>
                <ChangeLink id={eco.id} /> is under review. Recall it to change them.
              </>
            ) : (
              "This item is released, so adding or removing a manufacturer needs an ECO. Suppliers, prices and manufacturer status stay open."
            )}
          </div>
        </div>
      )}
      <SourceEdits c={eco} itemId={item.id} />
      {list.map((a) => (
        <div key={a.id} className="aml">
          <div className="aml-head">
            <div>
              <b>{a.mfr?.name}</b> <span className="mono">{a.part.mpn}</span>{" "}
              <span
                className={`badge ${a.preference === "Primary" ? "st-ok" : "st-draft"}`}
              >
                {a.preference}
              </span>
            </div>
            <div className="aml-meta">
              Manufacturer status{" "}
              {edit ? (
                <Select
                  value={a.part.lifecycle}
                  onChange={(v) =>
                    run("setMfrPartLifecycle", {
                      mfrPartId: a.part.id,
                      lifecycle: v,
                    })
                  }
                  options={["Active", "NRND", "EOL", "Obsolete"]}
                />
              ) : (
                <span
                  className={`flag ${a.part.lifecycle === "Active" ? "ok" : a.part.lifecycle === "EOL" ? "error" : "warn"}`}
                >
                  {a.part.lifecycle}
                </span>
              )}
              {a.part.lifecycleSource && (
                <small>
                  {a.part.lifecycleSource} · {a.part.lifecycleAsOf}
                </small>
              )}
              <span>RoHS {a.part.rohs}</span>
              {listEdit && (
                <Button variant="outline" size="sm"
                  className="ghost small"
                  onClick={() =>
                    run("removeAml", { amlId: a.id }, removed)
                  }
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
          <PartFacts mfrPartId={a.part.id} />
          <Avl mfrPartId={a.part.id} edit={edit} />
        </div>
      ))}
      {!list.length && (
        <Empty>
          No approved manufacturer yet. Purchasing cannot buy this part until
          one is added.
        </Empty>
      )}
      {listEdit && (
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              run(
                "addAml",
                { itemId: item.id, mfrId, mpn, preference: pref },
                added,
              )
            )
              setMpn("");
          }}
        >
          <b>Add manufacturer part</b>
          <Select
            value={mfrId}
            onChange={setMfrId}
            options={s.manufacturers.map((m) => ({
              value: m.id,
              label: m.name,
            }))}
          />
          <Input
            value={mpn}
            onChange={(e) => setMpn(e.target.value)}
            placeholder="Manufacturer part number"
            aria-label="Manufacturer part number"
          />
          <Select
            value={pref}
            onChange={setPref}
            options={["Primary", "Alternate"]}
          />
          <Button>Add</Button>
        </form>
      )}
    </>
  );
}

function Avl({ mfrPartId, edit }) {
  const { s, run } = useStore();
  const rows = avlOf(s, mfrPartId);
  const [sup, setSup] = useState(s.suppliers[0]?.id);
  const [price, setPrice] = useState("");
  const [lead, setLead] = useState("");
  const [moq, setMoq] = useState("");
  return (
    <>
      <table className="stack small-table">
        <thead>
          <tr>
            <th>Supplier</th>
            <th>Type</th>
            <th className="num">Unit price</th>
            <th className="num">Lead time</th>
            <th className="num">MOQ</th>
            {edit && <th><span className="sr">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.id}>
              <td>{v.supplier?.name}</td>
              <td>{v.supplier?.type}</td>
              <td className="num">{money(v.unitPrice)}</td>
              <td className="num">{v.leadTimeWeeks} wk</td>
              <td className="num">{v.moq.toLocaleString()}</td>
              {edit && (
                <td>
                  <Button variant="outline" size="sm"
                    className="ghost small"
                    onClick={() => run("removeAvl", { avlId: v.id })}
                  >
                    Remove
                  </Button>
                </td>
              )}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan="6" className="muted">
                No approved supplier for this manufacturer part.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {edit && (
        <form
          className="inline small-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              run(
                "addAvl",
                {
                  mfrPartId,
                  supplierId: sup,
                  unitPrice: price,
                  leadTimeWeeks: lead,
                  moq,
                },
                "Supplier added.",
              )
            ) {
              setPrice("");
              setLead("");
              setMoq("");
            }
          }}
        >
          <Select
            value={sup}
            onChange={setSup}
            options={s.suppliers.map((x) => ({ value: x.id, label: x.name }))}
          />
          <Input
            type="number"
            step="any"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="Price"
            aria-label="Unit price"
          />
          <Input
            type="number"
            value={lead}
            onChange={(e) => setLead(e.target.value)}
            placeholder="Lead wk"
            aria-label="Lead time weeks"
          />
          <Input
            type="number"
            value={moq}
            onChange={(e) => setMoq(e.target.value)}
            placeholder="MOQ"
            aria-label="Minimum order quantity"
          />
          <Button variant="outline" className="ghost">Add supplier</Button>
        </form>
      )}
    </>
  );
}

function Files({ rev, files, editable }) {
  const { run, notify } = useStore();
  const onFiles = (list) =>
    upload(list, run, "revision", rev.id, undefined, notify);
  return (
    <>
      <p className="muted">
        Files belong to Rev {rev.rev}. When a new revision is made, its files
        are copied forward, and this revision keeps its own set. New uploads
        include file content. Starter files are examples.
      </p>
      {files.length ? (
        <table className="stack">
          <thead>
            <tr>
              <th>File</th>
              <th>Size</th>
              <th>Added</th>
              <th>By</th>
              {editable && <th><span className="sr">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id}>
                <td className="mono">
                  <FileLink file={f} />
                  <VersionHistory file={f} />
                </td>
                <td>{fileSize(f.size)}</td>
                <td>{shortDate(f.addedAt)}</td>
                <td>{f.addedBy}</td>
                {editable && (
                  <td>
                    <ReplaceFile file={f} />
                    {!f.previous && (
                      <Button variant="outline" size="sm"
                        className="ghost small"
                        onClick={() => run("removeFile", { fileId: f.id })}
                      >
                        Remove
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty>No files on this revision.</Empty>
      )}
      {editable && (
        <label
          className="drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFiles(e.dataTransfer.files);
          }}
        >
          <input
            type="file"
            multiple
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = "";
            }}
          />
          Drop files here or click to attach
        </label>
      )}
    </>
  );
}

function ChangesTab({ changes, itemId }) {
  if (!changes.length)
    return <Empty>No change requests or orders have touched this item.</Empty>;
  return (
    <DataTable
      inline
      label="Changes touching this item"
      data={changes}
      getRowId={(c) => c.id}
      columns={[
        { id: "n", header: "Number", size: 110, accessorFn: (c) => c.id, cell: ({ row }) => <ChangeLink id={row.original.id} /> },
        { id: "t", header: "Title", size: 280, accessorFn: (c) => c.title },
        { id: "ty", header: "Type", size: 80, accessorFn: (c) => c.type },
        { id: "st", header: "Status", size: 120, accessorFn: (c) => c.status, cell: ({ row }) => <Status value={row.original.status} /> },
        {
          id: "rv",
          header: "Revision",
          size: 120,
          accessorFn: (c) => {
            const a = c.affected.find((x) => x.itemId === itemId);
            return c.type === "ECO" && a?.toRev ? `${a.fromRev || "new"} to ${a.toRev}` : "";
          },
        },
      ]}
    />
  );
}

function approvedBy(s, r) {
  const c = changeById(s, r.ecoId);
  const names = (c?.approvals || [])
    .filter((a) => a.decision === "Approved" && a.by)
    .map((a) => a.by);
  if (names.length)
    return [...new Set(names)].join(", ") + (isUnreleased(r) ? " (so far)" : "");
  return r.releasedBy || (isUnreleased(r) ? "Not yet approved" : "");
}

function RevChange({ s, r, first }) {
  const c = changeById(s, r.ecoId);
  if (!r.ecoId)
    return (
      <span className="rb-what">
        {r.status === "Working"
          ? "New part, working draft"
          : first
            ? "First release"
            : "No change order on record"}
        <span className="muted">Lifecycle {r.lifecycle}</span>
      </span>
    );
  return (
    <span className="rb-what">
      <span>
        <ChangeLink id={r.ecoId} /> {c?.title}
      </span>
      <span className="muted">Lifecycle {r.lifecycle}</span>
    </span>
  );
}

function RevEffective({ s, r }) {
  if (r.releasedAt) return shortDate(r.effective ? r.effective + "T12:00:00" : r.releasedAt);
  const eff = changeById(s, r.ecoId)?.effectiveDate;
  if (eff) return <span className="muted">Planned {shortDate(eff + "T12:00:00")}</span>;
  return <span className="muted">Not released</span>;
}

/** Revision block for the printed drawing sheet only; on screen it lives in the History tab. */
function RevisionPrint({ revs }) {
  const { s } = useStore();
  return (
    <section className="print-only rb-print" hidden>
      <h2>Revision block</h2>
      <table>
        <thead>
          <tr>
            <th>Rev</th>
            <th>What changed</th>
            <th>Effective</th>
            <th>Approved by</th>
          </tr>
        </thead>
        <tbody>
          {revs.map((r, i) => (
            <tr key={r.id} className={isUnreleased(r) ? "rb-pend" : ""}>
              <td>
                <RevBubble letter={r.rev} pending={isUnreleased(r)} size="sm" /> {revStatus(s, r).text}
              </td>
              <td>
                <RevChange s={s} r={r} first={i === revs.length - 1} />
              </td>
              <td>
                <RevEffective s={s} r={r} />
              </td>
              <td>{approvedBy(s, r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function History({ item, revs }) {
  const { s } = useStore();
  const [a, setA] = useState(revs[1]?.id || revs[0]?.id);
  const [b, setB] = useState(revs[0]?.id);
  const ra = revById(s, a);
  const rb = revById(s, b);
  const attrs = diffAttrs(ra, rb);
  const bom = diffBom(s, a, b).filter((d) => d.type !== "same");
  const events = s.audit.filter(
    (e) =>
      String(e.target).startsWith(item.number) ||
      String(e.detail).includes(item.number) ||
      e.delta?.some((d) => revs.some((r) => r.id === d.id || r.ecoId === d.id)),
  );
  return (
    <>
      <DataTable
        inline
        toolbar={false}
        label="Revision history"
        data={revs}
        getRowId={(r) => r.id}
        rowProps={(r) => (isUnreleased(r) ? { className: "rb-pend" } : {})}
        columns={[
          {
            id: "rev",
            header: "Rev",
            size: 150,
            accessorFn: (r) => r.rev,
            cell: ({ row }) => (
              <span className="rb-rev">
                <RevBubble letter={row.original.rev} pending={isUnreleased(row.original)} size="sm" />
                <RevStatus rev={row.original} />
              </span>
            ),
          },
          {
            id: "what",
            header: "What changed",
            size: 340,
            accessorFn: (r) => changeById(s, r.ecoId)?.title || "",
            cell: ({ row }) => (
              <RevChange s={s} r={row.original} first={row.original.id === revs[revs.length - 1]?.id} />
            ),
          },
          {
            id: "eff",
            header: "Effective",
            size: 130,
            accessorFn: (r) => r.effective || r.releasedAt || changeById(s, r.ecoId)?.effectiveDate || "",
            cell: ({ row }) => <RevEffective s={s} r={row.original} />,
          },
          {
            id: "by",
            header: "Approved by",
            size: 200,
            accessorFn: (r) => approvedBy(s, r),
          },
        ]}
      />
      {revs.length > 1 && (
        <>
          <h3>Compare revisions</h3>
          <div className="inline">
            <Select
              value={a}
              onChange={setA}
              options={revs.map((r) => ({
                value: r.id,
                label: `Rev ${r.rev}`,
              }))}
            />
            <span>to</span>
            <Select
              value={b}
              onChange={setB}
              options={revs.map((r) => ({
                value: r.id,
                label: `Rev ${r.rev}`,
              }))}
            />
          </div>
          <Compare a={ra} b={rb} />
          <Redlines attrs={attrs} bom={bom} />
          {[ra, rb].map((r) => (
            <p key={r.id}>
              Rev {r.rev} files ·{" "}
              {s.files
                .filter((f) => f.ownerId === r.id)
                .map((f) => f.name)
                .join(", ") || "None"}{" "}
              · Approved sources at release ·{" "}
              {r.sources?.map((x) => x.part.mpn).join(", ") || "No snapshot"}
            </p>
          ))}
        </>
      )}
      {events.length > 0 && (
        <>
          <h3>Audit trail</h3>
          <ul className="audit">
            {events.map((e) => (
              <li key={e.id}>
                <span className="muted">{shortDate(e.at)}</span> {e.user}:{" "}
                {e.action} {e.target} <span className="muted">{e.detail}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

const show = (v) => (v === undefined || v === null || v === "" ? "" : String(v));

/** One value on the Was side: struck in late red when it changes, muted when it does not. */
function WasVal({ v, changed }) {
  if (!show(v)) return <span className="wi-none">None</span>;
  return changed ? <del className="wi-was">{show(v)}</del> : <span className="wi-same">{show(v)}</span>;
}
/** One value on the Is side: teal when new, muted when unchanged. */
function IsVal({ v, changed }) {
  if (!show(v)) return <span className="wi-none">None</span>;
  return changed ? <ins className="wi-is">{show(v)}</ins> : <span className="wi-same">{show(v)}</span>;
}

/** Quantity and reference designators of one BOM line on one side. */
function BomSide({ d, side }) {
  const Val = side === "was" ? WasVal : IsVal;
  const gone = side === "was" ? d.type === "added" : d.type === "removed";
  if (gone)
    return <span className="wi-none">{side === "was" ? "Not in BOM" : "Removed from BOM"}</span>;
  const qty = side === "was" ? d.fromQty : d.toQty;
  const ref = side === "was" ? d.fromRef : d.toRef;
  const whole = d.type !== "changed";
  return (
    <span className="wi-line">
      <span className="wi-k">Qty</span>{" "}
      <Val v={qty} changed={whole || d.fromQty !== d.toQty} />
      {(show(d.fromRef) || show(d.toRef)) && (
        <>
          <span className="wi-k">Ref</span>{" "}
          <Val v={ref} changed={whole || show(d.fromRef) !== show(d.toRef)} />
        </>
      )}
    </span>
  );
}

const KIND = { added: "Added", removed: "Removed", changed: "Changed" };

/** Was / is redline of attribute and BOM changes, drawn like a drawing change notice. */
export function Redlines({ attrs, bom }) {
  const { s } = useStore();
  if (!attrs.length && !bom.length) return <Empty>No differences.</Empty>;
  return (
    <div className="redlines wi">
      {attrs.length > 0 && (
        <table className="wi-table wi-attrs">
          <caption className="wi-cap">Attributes</caption>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col" className="wi-h-was">Was</th>
              <th scope="col" className="wi-h-is">Is</th>
            </tr>
          </thead>
          <tbody>
            {attrs.map((d) => (
              <tr key={d.field}>
                <th scope="row" className="wi-field">{d.field}</th>
                <td data-label="Was" className="wi-c-was"><WasVal v={d.from} changed /></td>
                <td data-label="Is" className="wi-c-is"><IsVal v={d.to} changed /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {bom.length > 0 && (
        <table className="wi-table wi-bom">
          <caption className="wi-cap">BOM lines</caption>
          <thead>
            <tr>
              <th scope="col" className="num">Find</th>
              <th scope="col">Part</th>
              <th scope="col" className="wi-h-was">Was</th>
              <th scope="col" className="wi-h-is">Is</th>
            </tr>
          </thead>
          <tbody>
            {bom.map((d) => (
              <tr key={d.childItemId} className={`wi-row wi-${d.type}`}>
                <td data-label="Find" className="num wi-find">{d.find ?? ""}</td>
                <td data-label="Part" className="wi-part">
                  <span className="wi-pn">
                    <ItemLink id={d.childItemId} />
                    <span className={`wi-kind wi-kind-${d.type}`}>{KIND[d.type]}</span>
                  </span>
                  <span className="wi-desc">{currentRev(s, d.childItemId)?.description}</span>
                </td>
                <td data-label="Was" className="wi-c-was"><BomSide d={d} side="was" /></td>
                <td data-label="Is" className="wi-c-is"><BomSide d={d} side="is" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
