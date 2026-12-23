import { Button } from "./kit/button";
import {
  Tabs as RootTabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "./kit/tabs";
import { Badge } from "./kit/badge";
import { Copy } from "lucide-react";
import { createPortal } from "react-dom";
import { useState, useEffect, useId } from "react";
import { useStore } from "../lib/store.jsx";
import { toCsv, currentRev, revStatus } from "../lib/rules.js";

export const go = (hash) => {
  window.location.hash = hash;
};

export function Link({ to, children, className }) {
  return (
    <a href={`#${to}`} className={className}>
      {children}
    </a>
  );
}

export function ItemLink({ id }) {
  return (
    <Link to={`item-${id}`} className="pn">
      {id}
    </Link>
  );
}

export function ChangeLink({ id }) {
  return (
    <Link to={`change-${id}`} className="pn">
      {id}
    </Link>
  );
}

const LC = {
  "In Design": "lc-design",
  Prototype: "lc-proto",
  Production: "lc-prod",
  "Not for New Design": "lc-nfnd",
  Obsolete: "lc-obs",
};
export function Lifecycle({ value }) {
  return (
    <Badge
      variant="outline"
      className={`badge ${LC[value] || ""}`}
      title={GLOSSARY[value]}
    >
      {value}
    </Badge>
  );
}

const ST = {
  Draft: "st-draft",
  Submitted: "st-submitted",
  "In Work": "st-work",
  "In Review": "st-review",
  Approved: "st-ok",
  Released: "st-done",
  Closed: "st-done",
  Rejected: "st-bad",
  Cancelled: "st-draft",
  Working: "st-draft",
  Pending: "st-pending",
  Superseded: "st-draft",
};
export function Status({ value }) {
  return (
    <Badge
      variant="outline"
      className={`badge status-chip ${ST[value] || ""}`}
      title={GLOSSARY[value] || CHANGE_STATUS[value]}
    >
      {value}
    </Badge>
  );
}

/**
 * The status of a revision as it applies today. A release that waits for its date says so, and the
 * revision it will replace still reads as released.
 */
export function RevStatus({ rev }) {
  const { s } = useStore();
  const st = revStatus(s, rev);
  if (st.text === rev?.status) return <Status value={rev.status} />;
  return (
    <Badge
      variant="outline"
      className={`badge status-chip ${st.starts ? "st-pending" : "st-done"}`}
      title={
        st.starts
          ? "Approved and locked. Builds and orders switch to it on this date."
          : "Still used for builds before this date. A newer revision takes over then."
      }
    >
      {st.text}
    </Badge>
  );
}

const CHANGE_STATUS = {
  Draft: "Being written. Only the author can edit it.",
  Submitted: "Sent in. Waiting for an engineer to turn it into an ECO.",
  "In Work": "An ECO is carrying out this request.",
  "In Review": "Waiting for the approvers to sign.",
  Approved: "All approvers signed. Ready for an engineer to release.",
  Rejected: "An approver said no. The author fixes it and submits again.",
  Closed: "Done. The ECO that carried it out was released.",
  Cancelled: "Stopped. Nothing changed.",
};
const FLAG_TIPS = {
  "Sole source by design":
    "A custom part made by one company on purpose, such as our own chip or board. Normal, but protect it with stock or long orders.",
  "Manufacturer EOL":
    "The manufacturer is stopping this part. Plan a replacement.",
  "Manufacturer NRND": "The manufacturer is winding this part down.",
  "No approved source":
    "Purchasing cannot buy this part until a manufacturer is approved.",
};
export function Flags({ flags }) {
  if (!flags?.length) return null;
  return (
    <span className="flags">
      {flags.map((f) => (
        <Badge
          variant="outline"
          key={f.text}
          className={`flag ${f.level}${f.text === "Manufacturer EOL" ? " flag-eol" : ""}`}
          title={
            f.text === "Single source"
              ? GLOSSARY["Single source"]
              : FLAG_TIPS[f.text]
          }
        >
          {f.text === "Manufacturer EOL" ? (
            <>
              <span className="sr">Manufacturer </span>EOL
            </>
          ) : (
            f.text
          )}
        </Badge>
      ))}
    </span>
  );
}

export function Tabs({ tabs, active, onChange, children }) {
  return (
    <RootTabs value={active} onValueChange={onChange} className="kit-tabs">
      <TabsList className="tabs scroll" aria-label="Part record">
        {tabs.map((t) => (
          <TabsTrigger
            key={t.key}
            value={t.key}
            className={active === t.key ? "on" : ""}
          >
            {t.label}
            {t.count != null && (
              <Badge variant="secondary" className="count">
                {t.count}
              </Badge>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.key} value={t.key}>
          {t.key === active ? children : null}
        </TabsContent>
      ))}
    </RootTabs>
  );
}
export function CopyCsv({ rows, label = "Copy CSV" }) {
  const { notify } = useStore();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toCsv(rows));
      notify(`Copied ${rows.length - 1} rows. Paste into Excel or Sheets.`);
    } catch {
      notify("Copy was blocked by the browser.", "error");
    }
  };
  return (
    <Button variant="outline" className="ghost kit-copy" onClick={copy}>
      <Copy size={16} />
      {label}
    </Button>
  );
}

export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Select({ value, onChange, options, disabled, id, label }) {
  return (
    <select
      id={id}
      aria-label={label || "Choose an option"}
      value={value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) =>
        typeof o === "string" ? (
          <option key={o}>{o}</option>
        ) : (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ),
      )}
    </select>
  );
}

/** Text input that saves on blur or Enter, so the audit trail logs one edit, not every keystroke. */
export function EditText({
  value,
  onSave,
  disabled,
  type = "text",
  placeholder,
  ariaLabel,
}) {
  const [v, setV] = useState(value ?? "");
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setV(value ?? "");
  }
  const save = () => {
    if (String(v) !== String(value ?? "")) onSave(v);
  };
  if (disabled)
    return (
      <span className="ro">
        {value === "" || value == null ? "-" : String(value)}
      </span>
    );
  return (
    <input
      aria-label={ariaLabel}
      type={type}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

export function PartPicker({
  warnings,
  onPick,
  exclude = [],
  placeholder = "Type a part number or description",
  id,
}) {
  const { s } = useStore();
  const [q, setQ] = useState("");
  const hits =
    q.length < 2
      ? []
      : s.items
          .filter((i) => !exclude.includes(i.id))
          .filter((i) => {
            const r = currentRev(s, i.id);
            return (i.number + " " + (r?.description || ""))
              .toLowerCase()
              .includes(q.toLowerCase());
          })
          .slice(0, 8);
  return (
    <div className="picker">
      <input
        id={id}
        value={q}
        placeholder={placeholder}
        onChange={(e) => setQ(e.target.value)}
        aria-label={placeholder}
      />
      {hits.length > 0 && (
        <ul>
          {hits.map((i) => {
            const r = currentRev(s, i.id);
            return (
              <li key={i.id}>
                <button
                  onClick={() => {
                    onPick(i.id);
                    setQ("");
                  }}
                >
                  <b>{i.number}</b> {r?.description}
                  {warnings?.(i.id)}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// Empty state: one short line saying what the space is for, plus at most one
// action. `action` is { label, to } (a hash link), { label, onClick } (a
// button) or any React node. Without an action it stays a plain line, so the
// many inline callers keep their layout.
export function Empty({ children, action, className = "" }) {
  const cls = ("empty " + className).trim();
  if (!action) return <p className={cls}>{children}</p>;
  return (
    <div className={cls + " empty-act"}>
      <p>{children}</p>
      <EmptyAction action={action} />
    </div>
  );
}

function EmptyAction({ action }) {
  if (!action || typeof action !== "object" || !("label" in action)) return action;
  if (action.to)
    return (
      <a className="empty-cta" href={`#${action.to}`}>
        {action.label}
      </a>
    );
  return (
    <Button variant="outline" className="ghost empty-cta" onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

// Loading placeholder: ruled skeleton rows that match the table rhythm.
// Use as a React.lazy / Suspense fallback.
export function SkeletonRows({ rows = 6, label = "Loading" }) {
  return (
    <div className="sk-rows" role="status" aria-busy="true" aria-label={label}>
      <span className="sk sk-head" />
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="sk sk-row" />
      ))}
    </div>
  );
}

// ---------- plain-language helpers for new users ----------
export const GLOSSARY = {
  Item: "Anything with a part number: a chip, a board, a whole product, firmware or a drawing.",
  "Part number":
    "The permanent ID of an item. It never changes, even when the design does.",
  Rev: "Revision: a version of the item, shown as a letter. Only one revision is in use at a time.",
  Revision:
    "A version of the item, shown as a letter. Only one revision is in use at a time.",
  BOM: "Bill of materials: the recipe. Which parts, and how many, go into this item.",
  "Where-used": "The reverse of a BOM: every product that uses this part.",
  Lifecycle:
    "Our own status for the part. It says where the part may be used: new designs, existing products only, or nowhere. It is separate from the manufacturer status.",
  "Own cost":
    "Cost of this item alone. For an assembly that is only the assembly work; the BOM explorer shows the rolled-up cost with all parts inside.",
  "Effective date":
    "The day purchasing and the factory switch to the new revision. Releasing the ECO updates the record; this date moves the orders.",
  "Last-time buy":
    "The final order you can place before the manufacturer stops making a part.",
  "Gross requirement":
    "Units still to build times quantity per unit, after using subassemblies already in stock. What the plan needs before looking at stock of this part.",
  "On hand": "Stock physically in the warehouse today.",
  "On order": "Already ordered from a supplier, not yet received. An order with no arrival date, or a date that has passed, is listed but not counted as cover.",
  "Net shortage":
    "The largest gap, on any day, between what the builds need and what is on hand or confirmed to arrive by then.",
  MOQ: "Minimum order quantity: the smallest amount the supplier will sell.",
  ECR: 'Change request: "something should change, here is why". No design edits yet.',
  ECO: "Change order: the approved package that creates new revisions and edits BOMs.",
  AML: "Approved manufacturer list: which real-world parts may be used for this part number.",
  AVL: "Approved vendor list: which suppliers we may buy each approved part from.",
  MPN: "Manufacturer part number: the maker's own number for the part.",
  EOL: "End of life: the manufacturer is stopping this part.",
  NRND: "Not recommended for new design: the manufacturer is winding this part down.",
  "Single source":
    "Only one manufacturer is approved. If they have a problem, so do we.",
  Plant: "A site where products are built. Each plant has its own stock and its own builds.",
  "Lot number": "A number for one batch built together. A change can start at a lot instead of on a day.",
  "Engineering BOM": "The recipe as designed: what the product is made of, whoever builds it.",
  "Manufacturing BOM": "The recipe as built at one plant. It can add consumables, allow for scrap or leave out parts that arrive another way.",
  "Scrap allowance": "Extra parts planned for losses while building. 2% means planning 102 parts for every 100 used.",
  Deviation: "Permission, given before building, to depart from the released design for a limited number of units and time.",
  Waiver: "Acceptance, given after building, of units that already exist and miss a requirement.",
  Disposition:
    "What happens to stock already on hand when the change goes live.",
  "Faulty part":
    "A part with a defect, so no unit of it should be used. Its service spares are scrapped with the rest of the stock. In a normal phase-out the spares are good and are kept.",
  Redline:
    "A marked-up view of what changes: additions in green, removals struck through.",
  "Ext qty":
    "Extended quantity: quantity multiplied all the way up to the top product.",
  "Rolled-up cost": "Own cost plus every part inside it, times its quantity.",
  "Ref des":
    "Reference designators: the labels printed on the board, such as U1 or C12.",
  Pending:
    "A new revision being prepared inside an ECO. Not in use until the ECO is released.",
  Working:
    "A draft of a brand-new part. Not in use until released through an ECO.",
  Released: "The revision in use today. Locked: only an ECO can change it.",
  Superseded: "An older revision kept as history.",
  "In Design": "Being designed. Not allowed inside a Production product.",
  Prototype: "Used for test builds, not for volume production.",
  Production: "Approved for building and buying.",
  "Not for New Design":
    "Still bought and built for existing products. Not to be used in new ones.",
  Obsolete: "Stop using it. Not allowed inside a Production product.",
  RoHS: "A rule that limits hazardous substances (such as lead) in electronics. Each part needs a certificate from its manufacturer.",
  REACH:
    "A chemical-safety rule for products sold in the EU. Each part needs a declaration from its manufacturer.",
  "Tariff code":
    "A number customs uses to decide the import duty on a part. Also called the HTS or HS code.",
  "Country of origin":
    "The country where the part was made, for customs. It is not always where the manufacturer has its head office.",
  PFAS: "A large family of very long-lasting chemicals used in coatings, seals and cables. Many countries now limit them or ask companies to report them.",
  SVHC: "Substance of very high concern: a chemical on the EU list of the most harmful ones, such as lead.",
  SCIP: "An EU database. Sellers must list articles that contain more than 0.1% by weight of a substance of very high concern.",
  PCN: "Product change notice: the manufacturer tells you it will change how or where a part is made.",
  NCR: "Non-conformance report: a record that a part or lot did not meet its requirements.",
  CAPA: "Corrective and preventive action: the fix for the root cause of a quality problem, and a way to check it worked.",
  SCAR: "Supplier corrective action request: a formal request that a supplier fixes a problem they caused.",
  RFQ: "Request for quote: asking suppliers for price, stock and lead time.",
  ERP: "Enterprise resource planning system. It holds stock, purchase orders and work orders.",
  "Pre-flight check":
    "Checks release dates, items, units and BOM rows in Boxy before sending. Confirm the mapping in the ERP separately.",
  "ERP read-back":
    "A file exported from the ERP showing what it actually received, used to confirm it matches what Boxy sent.",
  Payload:
    "The data package Boxy sends to the ERP when a change is released.",
  Sandbox:
    "Sample data stored only in this browser. Nothing here is connected to ERP or DigiKey.",
  Missing:
    "No certificate is on file for this part and manufacturer yet. Open the part, add the certificate, and the row turns Compliant.",
};

/** A word with a dotted underline that explains itself on hover, focus or tap. */
export function Term({ k, children }) {
  const text = GLOSSARY[k];
  const [anchor, setAnchor] = useState(null);
  const id = useId();
  const hide = () => setAnchor(null);
  const place = (e) => setAnchor(e.currentTarget.getBoundingClientRect());
  useEffect(() => {
    if (!anchor) return;
    const onkey = (e) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("keydown", onkey);
    return () => {
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("keydown", onkey);
    };
  }, [anchor]);
  if (!text) return children ?? k;
  const width = Math.min(264, window.innerWidth - 24);
  const style = anchor && {
    width,
    left: Math.max(
      12,
      Math.min(
        anchor.left + (anchor.width - width) / 2,
        window.innerWidth - width - 12,
      ),
    ),
    ...(anchor.top > window.innerHeight / 2
      ? { bottom: window.innerHeight - anchor.top + 8 }
      : { top: anchor.bottom + 8 }),
  };
  return (
    <span
      className="term"
      tabIndex={0}
      onMouseEnter={place}
      onMouseLeave={hide}
      onFocus={place}
      onBlur={hide}
      aria-describedby={anchor ? id : undefined}
    >
      {children ?? k}
      {anchor &&
        createPortal(
          <span id={id} role="tooltip" className="definition" style={style}>
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}

const introKey = (id) => `plm-intro-${id}`;
/** Top-of-page explainer: what this page is for and what you can do. Can be folded away; remembers. */
export function PageIntro({ id, purpose, can = [], children }) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(introKey(id)) === "open";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    const v = !open;
    setOpen(v);
    try {
      localStorage.setItem(introKey(id), v ? "open" : "closed");
    } catch {
      /* ignore */
    }
  };
  return (
    <section
      className={`intro ${open ? "" : "folded"}`}
      aria-label="About this page"
    >
      <div className="intro-head">
        <p className="purpose">
          <Icon name="info" size={16} className="lead-icon" />
          {purpose}
        </p>
        <button className="ghost small" onClick={toggle} aria-expanded={open}>
          {open ? "Hide tips" : "Show tips"}
        </button>
      </div>
      {open && (
        <div className="intro-body">
          {can.length > 0 && (
            <div>
              <b>On this page you can</b>
              <ul>
                {can.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          {children && <div className="intro-more">{children}</div>}
        </div>
      )}
    </section>
  );
}

/** One clear instruction: what to do now, who does it, and the button to do it. */
export function NextStep({ tone = "do", title, children, action }) {
  return (
    <section className={`nextstep ${tone}`} aria-label="Your next step">
      <span className="ns-label">
        <Icon
          name={
            tone === "wait"
              ? "clock"
              : tone === "done"
                ? "check"
                : tone === "fix"
                  ? "alert"
                  : "arrow"
          }
        />
        {tone === "wait"
          ? "Waiting on someone else"
          : tone === "done"
            ? "Finished"
            : tone === "fix"
              ? "Needs fixing"
              : "Your next step"}
      </span>
      <h2>{title}</h2>
      {children && <div className="ns-body">{children}</div>}
      {action && <div className="ns-action">{action}</div>}
    </section>
  );
}

export function roleSummary(u) {
  if (!u) return "";
  if (u.role === "Admin")
    return "Can do everything: edit, approve any step and release.";
  if (u.role === "Engineer")
    return "Can edit parts and changes, and release approved ECOs. Cannot approve.";
  if (u.role === "Approver")
    return u.approvalRole === "Supply Chain"
      ? "Sets dates and stock decisions on changes and signs the Supply Chain step. Cannot edit parts."
      : `Signs the ${u.approvalRole} step of change orders. Cannot edit parts.`;
  return "Read-only: can look at everything, change nothing.";
}

const ICONS = {
  check: "M4 10.5l4 4 8-9",
  x: "M5 5l10 10M15 5L5 15",
  clock: "M10 3.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M10 6.5V10l2.5 2",
  info: "M10 3.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M10 9v4.5M10 6.6v.1",
  alert: "M10 3l7.5 13h-15zM10 8v3.5M10 13.9v.1",
  lock: "M5.5 9h9v7.5h-9zM7.5 9V6.5a2.5 2.5 0 0 1 5 0V9",
  pencil: "M4 16l1-4 8-8 3 3-8 8zM11.5 5.5l3 3",
  right: "M8 5l5 5-5 5",
  down: "M5 8l5 5 5-5",
  arrow: "M4 10h11M11 6l4 4-4 4",
};
/** Authored 20px stroke icons, one weight across the app. */
export function Icon({ name, size = 16, className = "" }) {
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Friendly dead-end replacement: says what is missing, suggests close matches, and offers a way back. */
export function NotFound({ what, id, candidates = [], backTo, backLabel }) {
  const score = (c) => {
    let n = 0;
    while (n < id.length && n < c.length && id[n] === c[n]) n++;
    return n;
  };
  const near = [...candidates]
    .map((c) => [c.id, c.label, score(c.id)])
    .filter((x) => x[2] >= 3)
    .sort((a, b) => b[2] - a[2])
    .slice(0, 5);
  return (
    <div className="card" role="status">
      <h1>
        {what} {id} was not found
      </h1>
      <p className="muted">
        It may have been renamed, deleted, or typed with a mistake. Press / to
        search by number or name.
      </p>
      {near.length > 0 && (
        <>
          <p>
            <b>Did you mean:</b>
          </p>
          <ul>
            {near.map(([cid, label]) => (
              <li key={cid}>
                <Link to={backTo + "-" + cid}>
                  {cid} · {label}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Link to={backTo === "item" ? "items" : "changes"}>{backLabel}</Link>
    </div>
  );
}
