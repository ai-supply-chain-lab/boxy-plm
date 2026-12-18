import {ReceiptHistory} from "../components/Manufacturing.jsx"
import {Executive,WorkspaceLinks} from "../components/Readiness.jsx"
import { useVirtualizer } from "@tanstack/react-virtual";
import { motion, useReducedMotion } from "motion/react";
import { Card } from "../components/kit/card";
import { Button } from "../components/kit/button";
import { StoryInvite } from "../components/Story.jsx";
import { SpendCharts } from "./SpendCharts.jsx";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  useReactTable,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  ArrowRight,
  ChevronsUp,
  ChevronsDown,
  Download,
  GitPullRequest,
  ShieldAlert,
  PackageMinus,
  Wallet,
  SlidersHorizontal,
  Search,
  ChevronRight,
  ChevronLeft,
  X,
  CalendarDays,
  Bookmark,
  Columns3,
  Info,
  Clock3,
  SquareArrowOutUpRight,
  PanelRightOpen,
  Inbox,
  CalendarClock,
} from "lucide-react";
import { useStore } from "../lib/store.jsx";
import {deadlines} from "../lib/followup.js"
import { waiting } from "../lib/work.js";
import { currentRev, money, toCsv, amlOf } from "../lib/rules.js";
const fmt = (n) => n.toLocaleString("en-US");
const cash = (n) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
const date = (d, long = false) =>
  d
    ? new Date(d + "T12:00:00").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        ...(long ? { year: "numeric" } : {}),
      })
    : "—";
const today = () => new Date().toLocaleDateString("sv-SE");
const deadline = (x) =>
  x.net ? [x.orderBy, x.ltb?.date].filter(Boolean).sort()[0] : "";
const due = (x) => deadline(x) && deadline(x) < today();
const byDate = [{ id: "deadline", desc: false }];
function IconButton({ title, onClick, active, children }) {
  return (
    <Button preserveLayout
      aria-label={title}
      title={title}
      className="plain"
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
function exportRows(rows) {
  const out = [
    [
      "Part",
      "Description",
      "Demand",
      "Stock",
      "On order",
      "Short",
      "Buy",
      "Coverage %",
      "Lead weeks",
      "Order by",
      "Estimated USD",
      "Source",
    ],
    ...rows.map((x) => [
      x.id,
      x.r.description,
      x.gross,
      x.onHand,
      x.onOrder,
      x.net,
      x.buy,
      x.cover,
      x.lead,
      deadline(x) || "",
      x.cost,
      x.offer?.supplier.name || "Estimate",
    ]),
  ];
  const href = URL.createObjectURL(
    new Blob(
      [
        toCsv(
          out.map((row) =>
            row.map((x) =>
              typeof x === "string" && /^[=+@-]/.test(x) ? "'" + x : x,
            ),
          ),
        ),
      ],
      { type: "text/csv;charset=utf-8" },
    ),
  );
  const a = document.createElement("a");
  a.href = href;
  a.download = "Boxy-materials-" + today() + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}
function Meter({ n }) {
  return (
    <div className="level" title={n + "% of demand covered after safety stock"}>
      <div>
        <i
          style={{
            width: n + "%",
            background:
              n < 35 ? "var(--tomato)" : n < 80 ? "var(--gold)" : "var(--jade)",
          }}
        />
      </div>
      {n}%
    </div>
  );
}
function Stats({ metrics }) {
  const reduce = useReducedMotion();
  return (
    <div className="kpis metric-deck">
      {metrics.map(([title, num, detail, I, tone, act]) => (
        <Card className={"metric-panel " + tone} key={title}>
          <motion.button
            whileHover={reduce ? undefined : { y: -2 }}
            transition={{ duration: 0.14 }}
            className={"kpi " + tone}
            onClick={act}
          >
            <span>
              <i>
                <I size={18} />
              </i>
              {title}
              <ArrowUpRight size={15} />
            </span>
            <div className="amount">
              <strong>{num}</strong>
              <small>{detail}</small>
            </div>
          </motion.button>
        </Card>
      ))}
    </div>
  );
}
function Gauge({ covered, total }) {
  const n = total ? covered / total : 0;
  return (
    <div className="gauge">
      <svg viewBox="0 0 230 128" aria-hidden="true">
        {Array.from({ length: 54 }, (_, i) => (
          <path
            key={i}
            d="M 115 7 V 26"
            stroke={i < Math.round(n * 54) ? "var(--jade)" : "var(--track)"}
            strokeWidth="3.7"
            strokeLinecap="round"
            transform={"rotate(" + (-96 + (i * 192) / 53) + " 115 115)"}
          />
        ))}
      </svg>
      <div>
        <strong>{total ? Math.round(n * 100) + "%" : "—"}</strong>
        <small>Fully covered</small>
      </div>
    </div>
  );
}
function Coverage({ all, product, pick }) {
  const { s } = useStore();
  const covered = all.filter((x) => !x.net).length;
  return (
    <section className="surface readiness">
      <div className="sectiontitle">
        <h2>Supply coverage</h2>
        <details className="helper">
          <summary
            title="How coverage is calculated"
            aria-label="How coverage is calculated"
          >
            <Info size={16} />
          </summary>
          <p>
            Parts with no shortage across the whole build plan, including safety
            stock. Select a product below to filter the table to its components.
          </p>
        </details>
      </div>
      <Gauge covered={covered} total={all.length} />
      <div className="glegend">
        <span>
          <i />
          {covered} of {all.length} covered
        </span>
        <span>
          <i />
          {all.length - covered} short
        </span>
      </div>
      <div className="productlist">
        <h3>
          By product <span>Parts covered</span>
        </h3>
        {s.buildPlan.map((b) => {
          const parts = all.filter((x) =>
              x.byProduct.some((y) => y.item.id === b.itemId && y.need > 0),
            ),
            n = parts.filter((x) => !x.net).length;
          const desc = currentRev(s, b.itemId)?.description || b.itemId;
          return (
            <Button preserveLayout
              key={b.itemId}
              title={desc + " · " + b.itemId}
              aria-pressed={b.itemId === product}
              onClick={() => pick(b.itemId === product ? "" : b.itemId)}
            >
              <span>
                <b>
                  {
                    desc
                      .replace("4-card AI workstation, ", "4-card · ")
                      .split(",")[0]
                  }
                </b>
                <small>
                  {n} / {parts.length}
                </small>
              </span>
              <div className="meterline">
                <i style={{ width: (n * 100) / (parts.length || 1) + "%" }} />
              </div>
            </Button>
          );
        })}
      </div>
      <a className="footerlink" href="#supply">
        View supply plan <ArrowRight size={15} />
      </a>
    </section>
  );
}
function ChangeQueue({ open }) {
  return (
    <section className="surface openqueue">
      <div className="sectiontitle">
        <h2>
          Change queue <span className="count">{open.length}</span>
        </h2>
        <a href="#changes">View all</a>
      </div>
      {!open.length && <p>No open changes.</p>}
      {open.slice(0, 6).map((c) => (
        <a className="changeentry" key={c.id} href={"#change-" + c.id}>
          <span>
            <b>{c.id}</b>
            <span
              className={
                "stamp " +
                (c.status === "In Review"
                  ? "warn"
                  : c.status === "Draft"
                    ? "neutral"
                    : "info")
              }
            >
              {c.status}
            </span>
          </span>
          {c.title}
        </a>
      ))}
    </section>
  );
}
function Inspect({ rows, id, select }) {
  const { s } = useStore(),
    ref = useRef(),
    index = rows.findIndex((x) => x.id === id),
    x = rows[index];
  useEffect(() => {
    const r = ref.current;
    if (!r) return;
    r.showModal();
    return () => r.close();
  }, []);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [id]);
  const close = () => select("");
  if (!x) return null;
  return (
    <dialog
      className="inspector"
      aria-label="Part review"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <div className="inspecttop">
          <PanelRightOpen size={17} /> Part review{" "}
          <span>
            {index + 1} of {rows.length}
          </span>
          <Button preserveLayout
            className="plain"
            aria-label="Previous part"
            disabled={!index}
            onClick={() => select(rows[index - 1].id)}
          >
            <ChevronLeft />
          </Button>
          <Button preserveLayout
            className="plain"
            aria-label="Next part"
            disabled={index === rows.length - 1}
            onClick={() => select(rows[index + 1].id)}
          >
            <ChevronRight />
          </Button>
          <IconButton title="Close review" onClick={close}>
            <X />
          </IconButton>
        </div>
        <div className="inspectbody">
          <a className="pn" href={"#item-" + id}>
            {id} <SquareArrowOutUpRight size={13} />
          </a>
          <h2>{x.r.description}</h2>
          <p>
            Rev {x.r.rev} · {x.r.lifecycle} ·{" "}
            {x.offer?.supplier?.name || "No supplier selected"}
          </p>
          <div className="chips">
            {x.flags.map((f, i) => (
              <span
                className={"stamp " + (f.level === "error" ? "bad" : "warn")}
                key={i}
              >
                {f.text}
              </span>
            ))}
          </div>
          <div className="buybox">
            <span>
              {x.net ? "Suggested buy" : "Fully covered"}
              <b>{fmt(x.buy)} units</b>
            </span>
            <span>
              Estimated cost<b>{money(x.cost)}</b>
            </span>
          </div>
          {x.net > 0 && (
            <p className={due(x) ? "urgent" : ""}>
              <CalendarClock size={16} />{" "}
              {deadline(x)
                ? "Order by " + date(deadline(x), true)
                : "Confirm supplier lead time"}{" "}
              · First gap {date(x.firstGap, true)}
            </p>
          )}
          <dl>
            {[
              ["Gross demand", fmt(x.gross)],
              ["On hand", fmt(x.onHand)],
              ["On order", fmt(x.onOrder)],
              ["Safety stock", fmt(x.reserve)],
              ["Peak shortage", fmt(x.net)],
              ["Minimum / pack", fmt(x.moq) + " / " + fmt(x.pack)],
              ["Lead time", x.lead ? x.lead + " weeks" : "Unknown"],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {x.expedite > 0 && (
            <p className="note">
              Moving {fmt(x.expedite)} units forward could reduce the new
              purchase to {fmt(x.purchasesAfterRush)} units. Confirm with your
              supplier.
            </p>
          )}
          <h3>Demand by build</h3>
          {x.byProduct.map((b) => (
            <a key={b.item.id} className="buildrow" href={"#bom-" + b.item.id}>
              <span>{b.item.id}</span>
              {date(b.date, true)}
              <b>{fmt(b.need)} units</b>
            </a>
          ))}
          <h3>Approved manufacturer parts</h3>
          {amlOf(s, id).map((a) => (
            <p key={a.id}>
              {a.mfr?.name} · {a.part?.mpn} ·{" "}
              {a.part?.lifecycle || a.preference}
            </p>
          ))}
          {!amlOf(s, id).length && <p>None listed</p>}
        </div>
        <div className="inspectactions">
          <a className="btn ghost" href={"#item-" + id}>
            Open part
          </a>
          <a className="btn" href={"#scenario/" + id}>
            Compare scenarios <ArrowRight size={16} />
          </a>
        </div>
      </div>
    </dialog>
  );
}
const defaults = {
  stock: false,
  required: false,
  source: false,
  cost: false,
  lead: false,
};
function BoxCheck({ mixed, ...props }) {
  return (
    <input
      type="checkbox"
      ref={(node) => {
        if (node) node.indeterminate = !!mixed;
      }}
      {...props}
    />
  );
}
function getPref() {
  try {
    return JSON.parse(localStorage.getItem("lp-view") || "{}");
  } catch {
    return {};
  }
}
export function Planner({ all, reports, children }) {
  const { s, user, notify, liveStatus } = useStore(),
    pref = useMemo(getPref, []);
  const computedAt = useMemo(() => {
    const raw = window.team ? liveStatus?.erp?.syncedAt : null;
    const d = raw ? new Date(raw) : new Date();
    return Number.isNaN(d.getTime())
      ? new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
      : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }, [all, liveStatus?.erp?.syncedAt]);
  const [filter, set] = useState(
    pref.filter === "All parts" ? "Demanded parts" : pref.filter || "Shortages",
  ),
    [q, search] = useState(pref.q || ""),
    [product, pick] = useState(pref.product || ""),
    [timing, when] = useState(pref.timing || ""),
    [selected, mark] = useState({}),
    [inspect, show] = useState(""),
    [popover, menu] = useState(""),
    [visibility, display] = useState({ ...defaults, ...pref.visibility }),
    [sorting, order] = useState(
      pref.sorting ||
        (pref.sort && pref.sort !== "Priority"
          ? [{ id: pref.sort === "Buy value" ? "cost" : "lead", desc: true }]
          : pref.sort
            ? []
            : byDate),
    );
  const holder = useRef(),
    pane = useRef();
  const short = all.filter((x) => x.net),
    risk = all.filter((x) => x.flags.length),
    open = s.changes.filter(
      (c) => !["Released", "Closed", "Cancelled"].includes(c.status),
    ),
    review = open.filter((c) => c.status === "In Review"),
    spend = short.reduce((a, x) => a + x.cost, 0),
    overdue = short.filter(due).length;
  const groups = { Shortages: short, "Supply risks": risk, "Demanded parts": all };
  const rows = useMemo(
    () =>
      (groups[filter] || all).filter(
        (x) =>
          (!product ||
            x.byProduct.some((b) => b.item.id === product && b.need > 0)) &&
          (!timing ||
            (timing === "late"
              ? due(x)
              : timing === "ltb"
                ? x.ltb
                : x.expedite)) &&
          [
            x.id,
            x.r.description,
            x.offer?.supplier?.name,
            ...x.flags.map((f) => f.text),
          ]
            .join(" ")
            .toLowerCase()
            .includes(q.trim().toLowerCase()),
      ),
    [all, filter, product, timing, q],
  );
  useEffect(() => {
    mark({});
    if (pane.current) pane.current.scrollTop = 0;
  }, [q, product, filter, timing]);
  useEffect(() => {
    const end = (e) => {
      if (
        e.key === "Escape" ||
        (e.type === "pointerdown" &&
          !e.target.closest(
            '.popbox,[aria-label="Choose columns"],[aria-label="Filter exceptions"]',
          ))
      )
        menu("");
    };
    document.addEventListener("pointerdown", end);
    document.addEventListener("keydown", end);
    return () => {
      document.removeEventListener("pointerdown", end);
      document.removeEventListener("keydown", end);
    };
  }, []);
  const cols = useMemo(
    () => [
      {
        id: "select",
        enableSorting: false,
        enableHiding: false,
        header: ({ table }) => (
          <BoxCheck
            aria-label="Select visible parts"
            checked={table.getIsAllRowsSelected()}
            mixed={table.getIsSomeRowsSelected()}
            onChange={table.getToggleAllRowsSelectedHandler()}
          />
        ),
        cell: ({ row }) => (
          <BoxCheck
            aria-label={"Select " + row.id}
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
          />
        ),
      },
      {
        id: "part",
        header: "Part / description",
        accessorFn: (x) => x.id,
        enableHiding: false,
        cell: ({ row: { original: x } }) => (
          <div className="namecell">
            <a href={"#item-" + x.id} className="pn">
              {x.id}
            </a>
            {x.ltb && <span className="endtag">EOL</span>}
            <small title={x.r.description}>{x.r.description}</small>
          </div>
        ),
      },
      {
        id: "source",
        header: "Supplier",
        accessorFn: (x) => x.offer?.supplier?.name || "—",
      },
      {
        id: "required",
        header: "Demand",
        accessorFn: (x) => x.gross,
        cell: (c) => fmt(c.getValue()),
      },
      {
        id: "stock",
        header: "On hand",
        accessorFn: (x) => x.onHand,
        cell: (c) => fmt(c.getValue()),
      },
      {
        id: "coverage",
        header: "Coverage",
        accessorFn: (x) => x.cover,
        cell: (c) => <Meter n={c.getValue()} />,
      },
      {
        id: "short",
        header: "Short",
        accessorFn: (x) => x.net,
        cell: (c) => (
          <b className={c.getValue() ? "urgent" : ""}>{fmt(c.getValue())}</b>
        ),
      },
      {
        id: "buy",
        header: "Buy qty",
        accessorFn: (x) => x.buy,
        cell: (c) => <b>{fmt(c.getValue())}</b>,
      },
      {
        id: "lead",
        header: "Lead",
        accessorFn: (x) => x.lead,
        cell: (c) => (c.getValue() ? c.getValue() + " wk" : "—"),
      },
      {
        id: "cost",
        header: "Buy value",
        accessorFn: (x) => x.cost,
        cell: (c) => cash(c.getValue()),
      },
      {
        id: "deadline",
        header: "Order by",
        accessorFn: (x) => deadline(x) || undefined,
        sortUndefined: "last",
        cell: ({ row: { original: x } }) => (
          <div title={date(deadline(x), true)} className={due(x) ? "past" : ""}>
            {due(x) && <Clock3 size={13} />}
            {date(deadline(x))}
            {deadline(x) &&
              deadline(x).slice(0, 4) !== today().slice(0, 4) &&
              " ’" + deadline(x).slice(2, 4)}
          </div>
        ),
      },
      {
        id: "review",
        header: () => <span className="sr">Review</span>,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <IconButton title={"Review " + row.id} onClick={() => show(row.id)}>
            <ChevronRight size={16} />
          </IconButton>
        ),
      },
    ],
    [],
  );
  const table = useReactTable({
    data: rows,
    columns: cols,
    state: { sorting, rowSelection: selected, columnVisibility: visibility },
    getRowId: (x) => x.id,
    onSortingChange: order,
    onRowSelectionChange: mark,
    onColumnVisibilityChange: display,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const ordered = table.getRowModel().rows.map((r) => r.original),
    chosen = ordered.filter((x) => selected[x.id]);
  const tableRows = table.getRowModel().rows;
  const virtual = tableRows.length > 100;
  const windowed = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => pane.current,
    getItemKey: (i) => tableRows[i].id,
    estimateSize: () => 55,
    overscan: 10,
    enabled: virtual,
  });
  const indexes = virtual ? windowed.getVirtualItems() : [];
  const space = (height) =>
    height > 0 ? (
      <tr aria-hidden="true" className="window-space">
        <td
          colSpan={table.getVisibleLeafColumns().length}
          style={{ height, padding: 0, border: 0 }}
        />
      </tr>
    ) : null;
  const reset = (name = "Shortages") => {
    search("");
    pick("");
    when("");
    set(name);
    order(byDate);
    mark({});
  };
  const view = (name, cost) => {
    reset(name);
    if (!cost) display({ ...visibility, deadline: true });
    if (cost) {
      display({ ...visibility, cost: true });
      order([{ id: "cost", desc: true }]);
    }
    holder.current.scrollIntoView({ block: "start" });
  };
  const ltb = all.filter((x) => x.ltb).length;
  const metrics = [
    [
      "Short parts",
      short.length,
      overdue
        ? overdue + " past order date"
        : "Of " + all.length + " required parts",
      PackageMinus,
      "red",
      () => view("Shortages"),
    ],
    [
      "Supply risks",
      risk.length,
      ltb + " last-time buy notice" + (ltb === 1 ? "" : "s"),
      ShieldAlert,
      "amber",
      () => view("Supply risks"),
    ],
    [
      "Open changes",
      open.length,
      review.length + " awaiting approval",
      GitPullRequest,
      "violet",
      () => (location.hash = "changes"),
    ],
    [
      "Planned spend",
      cash(spend),
      "Estimated USD",
      Wallet,
      "mint",
      () => view("Shortages", true),
    ],
  ];
  const personal=[...metrics]
  if(user.role==="Admin"){
    const late=deadlines(s).filter(x=>x.overdue)
    personal[3]=["Overdue gates",late.length,late.filter(x=>!x.owner).length+" unassigned",ShieldAlert,"red",()=>location.hash="due"]
  }else if(user.approvalRole==="Quality"){
    const issues=(s.records||[]).filter(r=>["Complaint","Audit","CAPA"].includes(r.type)&&r.state!=="Closed")
    personal[3]=["Quality records",issues.length,"Open audits, complaints and CAPAs",ShieldAlert,"violet",()=>location.hash="quality"]
  }else{
    personal[3]=["My actions",waiting(s,user).length,"Assigned to me",GitPullRequest,"mint",()=>location.hash="inbox"]
  }
  function save() {
    localStorage.setItem(
      "lp-view",
      JSON.stringify({ filter, q, sorting, product, timing, visibility }),
    );
    notify("View saved as your default in this browser.");
    menu("");
  }
  const [minimal, minimize] = useState(
    () => localStorage.getItem("lp-minimal") !== "no",
  );
  const isFiltered = !!(product || timing);
  return (
    <>
      <div className={"deskhead " + (minimal ? "minimal" : "")}>
        <Button preserveLayout
          className="plain togglecover"
          aria-label={minimal ? "Expand banner" : "Collapse banner"}
          title={minimal ? "Expand banner" : "Collapse banner"}
          onClick={() => {
            localStorage.setItem("lp-minimal", minimal ? "no" : "yes");
            minimize(!minimal);
          }}
        >
          {minimal ? <ChevronsDown size={17} /> : <ChevronsUp size={17} />}
        </Button>
        <div>
          <p>
            {reports ? (
              "Purchases, build costs and changes"
            ) : (
              <>
                <CalendarDays size={15} />
                {new Date().toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
                <i />{" "}
                <span>
                  {fmt(s.buildPlan.reduce((n, b) => n + b.qty, 0))} units across{" "}
                  {s.buildPlan.length} builds
                </span>
              </>
            )}
          </p>
          <h1>{reports ? "Performance reports" : "Planner overview"}</h1>
        </div>
        <div className="inline">
          <Button asChild>
            <a href="#scenario" className="btn">
              Run scenario <ArrowRight size={17} />
            </a>
          </Button>
          <Button
            variant="outline"
            className="ghost"
            disabled={!rows.length}
            onClick={() => exportRows(chosen.length ? chosen : ordered)}
          >
            <Download size={16} />
            {chosen.length ? "Export selected" : "Export CSV"}
          </Button>
        </div>
      </div>
      <section className={"foryou" + (overdue > 0 ? "" : " calm")} aria-label="For you">
        <div>
          <small>
            For you · {user.approvalRole || user.role}
          </small>
          <b>{
            user.approvalRole === "Supply Chain"
              ? overdue
                ? overdue + " part" + (overdue === 1 ? " is" : "s are") + " past the order date"
                : short.length + " short parts to cover"
              : user.approvalRole === "Quality"
                ? (s.records || []).filter((r) => ["NCR", "CAPA", "SCAR", "8D"].includes(r.type) && r.state !== "Closed").length + " open quality records"
                : user.approvalRole === "Engineering" || user.role === "Engineer"
                  ? open.filter((c) => c.status === "Draft" || c.status === "In Work").length + " changes in progress"
                  : user.role === "Admin"
                    ? open.length + " open changes across the team"
                    : "Read-only view of the plan"
          }</b>
        </div>
        <ul>
          {waiting(s, user).slice(0, 3).map((w) => (
            <li key={w.id + w.text}>
              <a href={w.page ? "#" + w.page : "#inbox"}>{w.text}</a>
            </li>
          ))}
          {!waiting(s, user).length && <li className="muted">Nothing is waiting on you.</li>}
        </ul>
        <a className="foryou-go" href={user.approvalRole === "Supply Chain" ? "#calendar" : user.approvalRole === "Quality" ? "#quality" : "#changes"}>
          Open my work
        </a>
      </section>
      <Stats metrics={reports||user.approvalRole==="Supply Chain"||user.role==="Viewer"?metrics:personal} />
      <div className="sourcebar">
        <div className="sourceinfo">
          <Info size={14} aria-hidden="true" />
          <span>
            {window.team
              ? "Team workspace · Check feed status for sync times"
              : "Sample data · Saved in this browser"}
          </span>
          <span className="calc-time">
            Calculated {computedAt}
          </span>
        </div>
        {!reports && !s.demo && <StoryInvite />}
      </div>
      {reports&&s.demo&&<ReceiptHistory key={user.id}/>}
      {reports?<Executive rows={all}/>:<WorkspaceLinks/>}
      {reports && <SpendCharts rows={short} deadline={deadline} />}
      {children}
      <div className="workbench">
        <section className="surface worklist" ref={holder}>
          <div className="sectiontitle">
            <div className="queue-title">
              <h2>Material exceptions</h2>
              {overdue > 0 && (
                <Button preserveLayout
                  className="late-toggle"
                  aria-pressed={timing === "late" && filter === "Shortages"}
                  title="Show all shortages past the order date"
                  onClick={() => {
                    if (timing === "late" && filter === "Shortages") {
                      when("");
                      return;
                    }
                    search("");
                    pick("");
                    set("Shortages");
                    when("late");
                  }}
                >
                  <Clock3 size={14} />
                  {overdue} overdue
                </Button>
              )}
            </div>
            <div className="righttools">
              <Button preserveLayout
                className="plain saveview"
                onClick={save}
                title="Save filters, sorting and columns as default"
              >
                <Bookmark size={15} />
                Save view
              </Button>
              <IconButton
                title="Choose columns"
                active={popover === "columns"}
                onClick={() => menu(popover === "columns" ? "" : "columns")}
              >
                <Columns3 size={17} />
              </IconButton>
            </div>
          </div>
          <div className="worktools">
            <div className="viewtabs">
              {Object.entries(groups).map(([k, list]) => (
                <Button
                  variant="ghost"
                  key={k}
                  aria-pressed={filter === k}
                  onClick={() => set(k)}
                >
                  {k}
                  <span>{list.length}</span>
                </Button>
              ))}
            </div>
            <div className="rowsearch">
              <Search size={15} />
              <input
                type="search"
                value={q}
                placeholder="Filter parts"
                aria-label="Filter parts"
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <IconButton
              title="Filter exceptions"
              active={isFiltered || popover === "filters"}
              onClick={() => menu(popover === "filters" ? "" : "filters")}
            >
              <SlidersHorizontal size={16} />
            </IconButton>
          </div>
          {popover && (
            <div
              className={"popbox " + popover}
              role="group"
              aria-label={popover}
            >
              {popover === "columns" ? (
                <>
                  <h3>Visible columns</h3>
                  {table
                    .getAllLeafColumns()
                    .filter((c) => c.getCanHide())
                    .map((c) => (
                      <label key={c.id}>
                        <input
                          type="checkbox"
                          checked={c.getIsVisible()}
                          onChange={(e) => {
                            if (!e.target.checked)
                              order((prev) =>
                                prev.filter((v) => v.id !== c.id),
                              );
                            c.toggleVisibility(e.target.checked);
                          }}
                        />
                        {c.columnDef.header}
                      </label>
                    ))}
                  <Button preserveLayout
                    className="ghost small"
                    onClick={() => {
                      display(defaults);
                      order(byDate);
                    }}
                  >
                    Reset columns
                  </Button>
                </>
              ) : (
                <>
                  <label>
                    Build
                    <select
                      aria-label="Build"
                      value={product}
                      onChange={(e) => pick(e.target.value)}
                    >
                      <option value="">All products</option>
                      {s.buildPlan.map((b) => (
                        <option key={b.itemId}>{b.itemId}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select
                      aria-label="Priority"
                      value={timing}
                      onChange={(e) => when(e.target.value)}
                    >
                      <option value="">Any priority</option>
                      <option value="late">Past order date</option>
                      <option value="ltb">Last-time buy</option>
                      <option value="rush">Earlier delivery possible</option>
                    </select>
                  </label>
                </>
              )}
              <Button preserveLayout className="small" onClick={() => menu("")}>
                Done
              </Button>
            </div>
          )}
          {(isFiltered || chosen.length > 0 || filter === "Supply risks") && (
            <div className="contextrow">
              {chosen.length > 0 ? (
                <>
                  <b>
                    {chosen.length} selected ·{" "}
                    {cash(chosen.reduce((n, x) => n + x.cost, 0))}
                  </b>
                  <Button preserveLayout className="plain" onClick={() => mark({})}>
                    Clear selection
                  </Button>
                </>
              ) : (
                <>
                  <span>
                    {product}{" "}
                    {
                      {
                        late: "Past order date",
                        ltb: "Last-time buy",
                        rush: "Earlier delivery possible",
                      }[timing]
                    }{" "}
                    {filter === "Supply risks"
                      ? "Includes single-source parts"
                      : ""}{" "}
                    · {rows.length} results
                  </span>
                  {isFiltered && (
                    <Button preserveLayout
                      className="plain"
                      onClick={() => {
                        when("");
                        pick("");
                      }}
                    >
                      Clear filters
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
          <div
            className="matrix"
            ref={pane}
            tabIndex={0}
            role="region"
            aria-label="Material exceptions table"
          >
            <div className="mobileSort">
              <label>
                <BoxCheck
                  aria-label="Select filtered rows"
                  checked={table.getIsAllRowsSelected()}
                  mixed={table.getIsSomeRowsSelected()}
                  onChange={table.getToggleAllRowsSelectedHandler()}
                />{" "}
                Select all
              </label>
              <select
                aria-label="Sort exceptions"
                value={sorting[0]?.id || ""}
                onChange={(e) =>
                  order(
                    e.target.value ? [{ id: e.target.value, desc: false }] : [],
                  )
                }
              >
                <option value="">Priority</option>
                {table
                  .getAllLeafColumns()
                  .filter((c) => c.getCanSort())
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.columnDef.header}
                    </option>
                  ))}
              </select>
              {sorting.length > 0 && (
                <IconButton
                  title={sorting[0].desc ? "Sort ascending" : "Sort descending"}
                  onClick={() =>
                    order([{ ...sorting[0], desc: !sorting[0].desc }])
                  }
                >
                  {sorting[0].desc ? (
                    <ArrowDown size={16} />
                  ) : (
                    <ArrowUp size={16} />
                  )}
                </IconButton>
              )}
            </div>
            <table className="exceptions" aria-rowcount={tableRows.length + 1}>
              <thead>
                {table.getHeaderGroups().map((g) => (
                  <tr key={g.id}>
                    {g.headers.map((h) => (
                      <th
                        key={h.id}
                        data-col={h.id}
                        aria-sort={
                          h.column.getIsSorted()
                            ? h.column.getIsSorted() === "asc"
                              ? "ascending"
                              : "descending"
                            : undefined
                        }
                      >
                        {h.column.getCanSort() ? (
                          <Button preserveLayout onClick={h.column.getToggleSortingHandler()}>
                            {h.column.columnDef.header}
                            {h.column.getIsSorted() === "asc" ? (
                              <ArrowUp />
                            ) : h.column.getIsSorted() === "desc" ? (
                              <ArrowDown />
                            ) : (
                              <ArrowUpDown />
                            )}
                          </Button>
                        ) : (
                          flexRender(h.column.columnDef.header, h.getContext())
                        )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {virtual && space(indexes[0]?.start)}
                {(virtual
                  ? indexes.map((x) => tableRows[x.index])
                  : tableRows
                ).map((row, i) => (
                  <tr
                    key={row.id}
                    className={
                      due(row.original) ||
                      row.original.flags.some((f) => f.level === "error")
                        ? "row-critical"
                        : row.original.ltb
                          ? "row-warn"
                          : ""
                    }
                    data-index={virtual ? indexes[i].index : i}
                    aria-rowindex={(virtual ? indexes[i].index : i) + 2}
                    ref={virtual ? windowed.measureElement : undefined}
                    aria-selected={row.getIsSelected()}
                    onClick={(e) => {
                      if (!e.target.closest("a,button,input,[data-col=select]"))
                        show(row.id);
                    }}
                  >
                    {row.getVisibleCells().map((c) => (
                      <td
                        key={c.id}
                        data-col={c.column.id}
                        data-label={
                          typeof c.column.columnDef.header === "string"
                            ? c.column.columnDef.header
                            : ""
                        }
                      >
                        {flexRender(c.column.columnDef.cell, c.getContext())}
                        {c.column.id === "part" &&
                          filter === "Supply risks" && (
                            <small className="risktext">
                              {row.original.flags.map((f) => f.text).join(", ")}
                            </small>
                          )}
                      </td>
                    ))}
                  </tr>
                ))}
                {virtual &&
                  space(windowed.getTotalSize() - (indexes.at(-1)?.end || 0))}
              </tbody>
            </table>
            {!ordered.length && (
              <div className="emptystate">
                <Inbox />
                <h3>No matching parts</h3>
                <Button preserveLayout
                  className="ghost"
                  onClick={() => {
                    reset("Demanded parts");
                    display({ ...visibility, deadline: true });
                  }}
                >
                  Show all parts
                </Button>
              </div>
            )}
          </div>
          <div className="gridfoot">
            {rows.length} of {all.length} parts{" "}
            <a href="#calendar">
              Order calendar <ArrowRight size={14} />
            </a>
          </div>
        </section>
        <div className="sidecards">
          <Coverage
            all={all}
            product={product}
            pick={(id) => {
              reset("Demanded parts");
              display({ ...visibility, deadline: true });
              pick(id);
              holder.current.scrollIntoView({ block: "start" });
            }}
          />
          <ChangeQueue open={open} />
        </div>
      </div>
      {inspect && <Inspect id={inspect} rows={ordered} select={show} />}
    </>
  );
}
