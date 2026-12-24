import {FactorySwitch} from "./components/Manufacturing.jsx"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./components/kit/dialog";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  CommandEmpty,
  CommandGroup,
} from "./components/kit/command";
import { Button } from "./components/kit/button";
import { DropdownMenu } from "radix-ui";
import { waiting } from "./lib/work.js";
import { useState, useEffect, useRef } from "react";
import { useStore } from "./lib/store.jsx";
import { Workspace } from "./pages/Workspace.jsx";
import { currentRev } from "./lib/rules.js";
import {
  LayoutDashboard,
  CalendarDays,
  Package,
  Network,
  FileUp,
  ChartNoAxesCombined,
  Boxes,
  GitPullRequest,
  SlidersHorizontal,
  Files,
  Building2,
  MessagesSquare,
  ShieldCheck,
  ClipboardCheck,
  Factory,
  ArrowRightLeft,
  Sparkles,
  History,
  GraduationCap,
  BookOpen,
  BookMarked,
  PanelLeft,
  ChevronRight,
  ChevronDown,
  Menu,
  X,
  Sun,
  Moon,
  Search,
  Bell,
  Rows3,
  Rows4,
  Waypoints,
  Inbox,
  CornerDownLeft,
  ArrowRight,
  TrendingUp,
  Hourglass,
  Shuffle,
  Table2,
  KeyRound,
  Plug,
  ScrollText,
  AlarmClock,
  FlaskConical,
  ShieldAlert,
  HelpCircle,
  RefreshCw,
  Check,
  LogOut,
} from "lucide-react";
import { ControlPage } from "./pages/ControlPage.jsx";
import { FirstParts, needsParts } from "./components/FirstParts.jsx";
import { EdgePage, EDGE_PAGES } from "./pages/Edge.jsx";
import {
  ActionDialog,
  ConflictDialog,
  HelpDrawer,
} from "./components/ActionDialog.jsx";
import { StoryBar } from "./components/Story.jsx";
import "./pages/edge.css";

const pageGroups = [
  [
    "Planning",
    ["desk", "Overview", LayoutDashboard],
    ["supply", "Supply plan", Boxes],
    ["plants", "Plants", Factory],
    ["calendar", "Order calendar", CalendarDays],
    ["scenario", "What-if analysis", Waypoints],
    ["exchange", "Supply imports", FileUp],
    ["reports", "Reports", ChartNoAxesCombined],
    ["exposure", "Inventory lab", FlaskConical],
    ["prices", "Price history", TrendingUp],
    ["ltb", "Last-time buy", Hourglass],
    ["alternates", "Alternates", Shuffle],
  ],
  [
    "Product",
    ["items", "Part library", Package],
    ["bom", "BOM explorer", Network],
    ["changes", "Changes", GitPullRequest],
    ["agent", "Draft with AI", Sparkles],
    ["mbom", "Plant BOMs", Factory],
    ["config", "Configurations", SlidersHorizontal],
    ["files", "Documents", Files],
    ["bulk", "Bulk edit", Table2],
    ["import", "Import parts", FileUp],
    ["cad", "CAD import", FileUp],
  ],
  [
    "Operations",
    ["companies", "Suppliers", Building2],
    ["portal", "Supplier desk", MessagesSquare],
    ["partsdata", "Parts data & notices", Hourglass],
    ["materials", "PFAS, SCIP & carbon", ClipboardCheck],
    ["quality", "Quality & CAPA", ShieldCheck],
    ["trace", "Traceability", Waypoints],
    ["deviations", "Deviations", ShieldAlert],
    ["compliance", "Compliance", ClipboardCheck],
    ["factory", "Manufacturing", Factory],
    ["erp", "ERP", ArrowRightLeft],
  ],
  [
    "Workspace",
    ["controls", "Release gates", ShieldAlert],
    ["workflows", "Approval workflows", GitPullRequest],
    ["fields", "Custom fields", SlidersHorizontal],
    ["audit", "Activity & backup", History],
    ["due", "Deadlines & requests", AlarmClock],
    ["trail", "Audit trail", ScrollText],
    ["access", "Permissions", KeyRound],
    ["connect", "API & integrations", Plug],
  ],
];
// Primary navigation: 16 destinations. Related pages are reached through a tab strip (see families).
const groups = [
  [
    "Planning",
    ["desk", "Overview", LayoutDashboard],
    ["supply", "Supply plan", Boxes],
    ["scenario", "Scenario lab", Waypoints],
    ["reports", "Reports", ChartNoAxesCombined],
  ],
  [
    "Product",
    ["items", "Part library", Package],
    ["bom", "BOM explorer", Network],
    ["changes", "Changes", GitPullRequest],
    ["files", "Documents", Files],
  ],
  [
    "Operations",
    ["companies", "Suppliers", Building2],
    ["quality", "Quality & CAPA", ShieldCheck],
    ["compliance", "Compliance", ClipboardCheck],
    ["factory", "Manufacturing", Factory],
    ["erp", "ERP", ArrowRightLeft],
  ],
  [
    "Workspace",
    ["controls", "Tasks & approvals", ShieldAlert],
    ["audit", "Activity & audit", History],
    ["access", "Access & integrations", KeyRound],
  ],
];
// Pages that live under a primary destination, shown as a tab strip above the page.
const families = {
  supply: [
    ["supply", "Supply plan"],
    ["plants", "Plants"],
    ["cutover", "Plant cutover"],
    ["calendar", "Order calendar"],
    ["exchange", "Supply imports"],
    ["prices", "Price history"],
    ["ltb", "Last-time buy"],
    ["alternates", "Alternates"],
  ],
  scenario: [
    ["scenario", "What-if analysis"],
    ["exposure", "Inventory lab"],
  ],
  items: [
    ["items", "Parts"],
    ["bulk", "Bulk edit"],
    ["import", "Import"],
  ],
  bom: [
    ["bom", "BOM tree"],
    ["mbom", "Plant BOMs"],
    ["config", "Configurations"],
    ["cad", "CAD import"],
  ],
  quality: [
    ["quality", "Quality & CAPA"],
    ["trace", "Traceability"],
    ["deviations", "Deviations"],
  ],
  changes: [
    ["changes", "Changes"],
    ["agent", "Draft with AI"],
  ],
  companies: [
    ["companies", "Suppliers"],
    ["portal", "Supplier desk"],
    ["partsdata", "Parts data & notices"],
  ],
  compliance: [
    ["compliance", "Certificates"],
    ["materials", "PFAS, SCIP & carbon"],
  ],
  controls: [
    ["controls", "Release gates"],
    ["due", "Deadlines & requests"],
    ["workflows", "Approval workflows"],
    ["fields", "Custom fields"],
  ],
  audit: [
    ["audit", "Activity & backup"],
    ["trail", "Audit trail"],
  ],
  access: [
    ["access", "Permissions"],
    ["connect", "API & integrations"],
  ],
};
const primaryOf = Object.fromEntries(
  Object.entries(families).flatMap(([root, tabs]) =>
    tabs.map(([id]) => [id, root]),
  ),
);
const helpPages = [
  ["home", "Training hub", GraduationCap],
  ["learn", "Lessons", BookOpen],
  ["guide", "Glossary", BookMarked],
];
const allPages = [
  ...pageGroups.flatMap((g) => g.slice(1)),
  ...helpPages,
  ["assist", "Ask Boxy", Sparkles],
  ["inbox", "Notifications", Inbox],
];
const custom = new Set(
  "desk calendar exchange scenario reports config files portal quality compliance factory erp assist audit inbox".split(
    " ",
  ),
);
export function Logo() {
  return (
    <a className="logotype" href="#desk" aria-label="Boxy PLM overview">
      <svg
        width="32"
        height="32"
        viewBox="8 4 124 124"
        fill="none"
        aria-hidden="true"
      >
        <line x1="70" y1="30" x2="70" y2="16" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
        <circle cx="70" cy="12" r="8" fill="#f5b82e" />
        <path d="M24 46 12 32h52l6 14M70 46l6-14h52l-12 14" fill="#e8ad6c" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" />
        <rect x="24" y="46" width="92" height="76" rx="10" fill="#d0904f" stroke="currentColor" strokeWidth="5" />
        <rect x="36" y="60" width="68" height="32" rx="16" fill="#0f2a44" />
        <circle cx="56" cy="76" r="8" fill="#5ee3f7" />
        <circle cx="84" cy="76" r="8" fill="#5ee3f7" />
        <path d="M58 104q12 9 24 0" stroke="#0f2a44" strokeWidth="5" strokeLinecap="round" />
      </svg>
      <span>
        Boxy <em>PLM</em>
      </span>
    </a>
  );
}
function QuickSearch({ close }) {
  const { s } = useStore(),
    [q, update] = useState("");
  const query = q.toLowerCase().trim();
  const actions = [
    ["new-ecr", "New change request (ECR)", "Action", GitPullRequest],
    ["new-eco", "New change order (ECO)", "Action", GitPullRequest],
    ["new-item", "New part", "Action", Package],
  ];
  const groupsOf = [
    ["Actions", actions],
    ["Pages", allPages.map(([id, name, ico]) => [id, name, "Page", ico])],
    [
      "Parts",
      s.items.map((x) => [
        "item-" + x.id,
        currentRev(s, x.id).description,
        x.id,
        Package,
      ]),
    ],
    [
      "Changes",
      s.changes.map((x) => ["change-" + x.id, x.title, x.id, GitPullRequest]),
    ],
    [
      "Suppliers",
      s.suppliers.map((x) => ["supplier-" + x.id, x.name, "Supplier", Building2]),
    ],
  ];
  const everything = groupsOf.flatMap(([, list]) => list);
  const recentIds = JSON.parse(localStorage.getItem("lp-recent") || "[]");
  const match = ([id, name, code]) =>
    (id + " " + name + " " + code).toLowerCase().includes(query);
  const shown = query
    ? groupsOf
        .map(([name, list]) => [name, list.filter(match).slice(0, 8)])
        .filter(([, list]) => list.length)
    : [
        [
          "Recent",
          recentIds
            .map((id) => everything.find((x) => x[0] === id))
            .filter(Boolean),
        ],
        ["Actions", actions],
        ["Pages", groupsOf[1][1].slice(0, 6)],
      ].filter(([, list]) => list.length);
  const remember = (id) =>
    localStorage.setItem(
      "lp-recent",
      JSON.stringify([id, ...recentIds.filter((x) => x !== id)].slice(0, 5)),
    );
  const [trigger] = useState(() => document.activeElement);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="kit-search"
        showCloseButton={false}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          trigger?.focus?.({ preventScroll: true });
        }}
      >
        <DialogTitle className="sr-only">Search workspace</DialogTitle>
        <DialogDescription className="sr-only">
          Find pages, part numbers, changes and suppliers.
        </DialogDescription>
        <Command label="Search" loop shouldFilter={false}>
          <div className="kit-query">
            <CommandInput
              aria-label="Search"
              value={q}
              onValueChange={update}
              placeholder="Find a part, change, supplier or page…"
            />
            <Button variant="outline" size="sm" onClick={close}>
              Esc
            </Button>
          </div>
          <CommandList>
            <CommandEmpty>
              No matching records. Try a shorter name or part number.
            </CommandEmpty>
            {shown.map(([name, list]) => (
              <CommandGroup key={name} heading={name}>
                {list.map(([id, label, code, I]) => (
                  <CommandItem
                    key={name + id}
                    value={name + id}
                    onSelect={() => {
                      remember(id);
                      location.hash = id;
                      close();
                    }}
                  >
                    <I size={16} />
                    <span>{label}</span>
                    <small>{code}</small>
                    <CornerDownLeft size={16} />
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          <div className="findfoot">
            <span>↑ ↓ Navigate · Enter to open</span>
            {query && (
              <a
                href="#items"
                onClick={() => {
                  sessionStorage.setItem("plm-q", q);
                  window.dispatchEvent(new Event("plm-search"));
                  close();
                }}
              >
                Search all part attributes <ArrowRight size={16} />
              </a>
            )}
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
function Navigation({ active, close, slim }) {
  const { s } = useStore();
  const [hidden, hide] = useState(() =>
    JSON.parse(localStorage.getItem("lp-groups") || "[]"),
  );
  const count = s.changes.filter(
    (x) => !["Released", "Closed", "Cancelled"].includes(x.status),
  ).length;
  const nav = ([id, title, I]) => (
    <a
      key={id}
      onClick={close}
      aria-label={title}
      title={title}
      href={"#" + id}
      aria-current={active === id ? "page" : undefined}
    >
      <I size={16} />
      <span>{title}</span>
      {id === "changes" && count > 0 && <small>{count}</small>}
    </a>
  );
  return (
    <nav aria-label="Main">
      <div className="navscroll">
        {groups.map(([name, ...links]) => {
          const folded = !slim && hidden.includes(name);
          return (
            <section key={name}>
              <button
                className="group"
                aria-expanded={!folded}
                onClick={() => {
                  const next = folded
                    ? hidden.filter((g) => g !== name)
                    : [...hidden, name];
                  hide(next);
                  localStorage.setItem("lp-groups", JSON.stringify(next));
                }}
              >
                {name}
                <ChevronDown size={16} />
              </button>
              {!folded && links.map(nav)}
            </section>
          );
        })}
      </div>
      <div className="navbase">{nav(["assist", "Ask Boxy", Sparkles])}</div>
    </nav>
  );
}
function MobilePanel({ active, close }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="menupanel"
      aria-label="Navigation"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="railcontent">
        <div className="brandtop">
          <Logo />
          <button className="plain" aria-label="Close menu" onClick={close}>
            <X />
          </button>
        </div>
        <Navigation active={active} close={close} />
      </div>
    </dialog>
  );
}
function TopNavigation({ active, section }) {
  const [expanded, setExpanded] = useState("");
  const ref = useRef(null);
  useEffect(() => {
    const closeOutside = (e) => {
      if (!ref.current?.contains(e.target)) setExpanded("");
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, []);
  useEffect(() => setExpanded(""), [active]);
  function keys(e, name) {
    const group = e.currentTarget;
    const links = () => Array.from(group.querySelectorAll("a"));
    if (e.key === "Escape") {
      setExpanded("");
      group.firstElementChild.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const at = links().indexOf(e.target);
    setExpanded(name);
    requestAnimationFrame(() => {
      const list = links();
      const idx =
        e.key === "ArrowDown" ? at + 1 : at < 1 ? list.length - 1 : at - 1;
      list[idx % list.length]?.focus();
    });
  }
  return (
    <nav ref={ref} className="topnav" aria-label="Sections">
      {groups.map(([name, ...links]) => (
        <div key={name} className="navset" onKeyDown={(e) => keys(e, name)}>
          <button
            aria-expanded={expanded === name}
            data-current={section === name}
            data-nav-domain={name.toLowerCase()}
            onClick={() => setExpanded(expanded === name ? "" : name)}
          >
            <span className="nav-dot" aria-hidden="true" />
            {name}
            <ChevronDown size={16} />
          </button>
          {expanded === name && (
            <div className="navdrop">
              {links.map(([id, label, I]) => (
                <a
                  key={id}
                  href={"#" + id}
                  onClick={() => setExpanded("")}
                  aria-current={active === id ? "page" : undefined}
                >
                  <I size={16} />
                  {label}
                  {active === id && <i />}
                </a>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}

export function Shell({ h, nav, el }) {
  const {
    s,
    user,
    toast,
    setToast,
    dialog,
    askConfirm,
    closeDialog,
    conflict,
    setConflict,
    replaceState,
    syncState,
    liveStatus,
    pendingUpdate,
    pullLatest,
    triggerLiveSync,
    run,
  } = useStore();
  const [root, arg] = h.split("/"),
    edge = Object.hasOwn(EDGE_PAGES, root),
    key = custom.has(root) || edge ? root : nav;
  const active = allPages.find((x) => x[0] === key) || Object.values(families).flat().find((x) => x[0] === key),
    section =
      (groups.find((g) =>
        g.slice(1).some((x) => x[0] === (primaryOf[key] || key)),
      ) || pageGroups.find((g) => g.slice(1).some((x) => x[0] === key)))?.[0] ||
      (helpPages.some((x) => x[0] === key) ? "Help" : "Workspace");
  const [dark, theme] = useState(localStorage.getItem("lp-tone") === "dark"),
    // Compact rows are the default; only an explicit "no" keeps roomy rows.
    [dense, compact] = useState(localStorage.getItem("lp-rows") !== "roomy"),
    [slim, fold] = useState(localStorage.getItem("lp-layout") !== "sidebar"),
    [search, find] = useState(false),
    [menu, open] = useState(false),
    [help, setHelp] = useState(false),
    [liveOpen, setLiveOpen] = useState(false);
  const liveRef = useRef(null);
  const helpFromMenu = useRef(false);
  const familyRef = useRef(null);
  const domain =
    key === "changes" || h.startsWith("change-") || h.startsWith("new-ec")
      ? "changes"
      : section === "Planning"
        ? "planning"
        : section === "Product"
          ? "product"
          : section === "Operations"
            ? "operations"
            : "workspace";
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("lp-tone", dark ? "dark" : "light");
    localStorage.setItem("lp-rows", dense ? "compact" : "roomy");
    localStorage.setItem("lp-layout", slim ? "top" : "sidebar");
  }, [dark, dense, slim]);
  useEffect(() => {
    const closeOutside = (e) => {
      if (!liveRef.current?.contains(e.target)) setLiveOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  useEffect(() => {
    const onkey = (e) => {
      if (document.querySelector('dialog[open],[data-slot="dialog-content"]'))
        return;
      if (
        (e.key === "/" && !/input|select|textarea/i.test(e.target.tagName)) ||
        ((e.metaKey || e.ctrlKey) && e.key === "k")
      ) {
        e.preventDefault();
        find(true);
      } else if (
        e.key === "?" &&
        !/input|select|textarea/i.test(e.target.tagName)
      ) {
        e.preventDefault();
        setHelp(true);
      }
    };
    // Two-key jumps: press g, then a letter, to go straight to a page.
    const JUMPS = { e:"erp",d:"due",i:"inbox",v:"portal", o: "desk", s: "supply", p: "items", b: "bom", c: "changes", q: "quality", f: "files", r: "reports" };
    let armed = 0;
    const onjump = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/input|select|textarea/i.test(e.target.tagName) || e.target.isContentEditable) return;
      if (document.querySelector('dialog[open],[data-slot="dialog-content"]')) return;
      const k = e.key.toLowerCase();
      if (armed && Date.now() - armed < 1500 && JUMPS[k]) {
        e.preventDefault();
        armed = 0;
        location.hash = JUMPS[k];
      } else armed = k === "g" ? Date.now() : 0;
    };
    window.addEventListener("keydown", onkey);
    window.addEventListener("keydown", onjump);
    return () => {
      window.removeEventListener("keydown", onkey);
      window.removeEventListener("keydown", onjump);
    };
  }, []);
  useEffect(() => {
    open(false);
    find(false);
    setLiveOpen(false);
    document.title = (active?.[1] || "Planner") + " · Boxy PLM";
    document
      .querySelector(".navscroll [aria-current]")
      ?.scrollIntoView({ block: "nearest" });
  }, [h]);
  const alerts = waiting(s, user).length;
  const sourceText =
    syncState === "saving"
      ? "Saving…"
      : syncState === "conflict"
        ? "Conflict"
        : syncState === "offline"
          ? "Reconnecting"
          : window.team
            ? "Live data"
            : "Sandbox data";
  const initials = user.name
    .split(" ")
    .map((x) => x[0])
    .slice(0, 2)
    .join("");
  const canSync = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const fmtSync = (iso) =>
    iso
      ? new Date(iso).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "Not synced yet";
  return (
    <div
      className={"studio " + (dense ? "dense " : "") + (slim ? "slim" : "")}
      data-domain={domain}
    >
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.querySelector("main").focus();
        }}
      >
        Skip to workspace
      </a>
      {!slim && (
        <aside className="mainrail">
          <div className="railcontent">
            <div className="brandtop">
              <Logo />
            </div>
            <Navigation active={primaryOf[key] || key} slim={slim} />
          </div>
        </aside>
      )}
      <div
        className={
          "canvas " +
          (["desk", "reports"].includes(key) ? "dashboard" : "recordpage")
        }
      >
        <header className="mast">
          <button
            className="plain drawerbtn"
            aria-label="Open navigation"
            onClick={() => open(true)}
          >
            <Menu />
          </button>
          <button
            className="plain collapsebtn"
            title={slim ? "Show sidebar" : "Hide sidebar"}
            aria-label="Show sidebar"
            aria-pressed={!slim}
            onClick={() => fold(!slim)}
          >
            <PanelLeft size={16} />
          </button>
          <div className="mastbrand">
            <Logo />
          </div>
          {slim ? (
            <TopNavigation active={primaryOf[key] || key} section={section} />
          ) : (
            <div className="breadcrumbs">
              <span>{section}</span>
              <ChevronRight size={16} />
              <b>{active?.[1]}</b>
            </div>
          )}
          <button
            className="searchtrigger"
            onClick={() => find(true)}
            aria-label="Search workspace"
          >
            <Search size={16} />
            <span>Search</span>
            <kbd>⌘ K</kbd>
          </button>
          {slim && (
            <a
              href="#assist"
              className="asklink"
              aria-label="Ask Boxy"
              title="Ask Boxy"
            >
              <Sparkles size={16} />
              <span>Ask Boxy</span>
            </a>
          )}
          <div className="livewrap" ref={liveRef}>
            <button
              type="button"
              className={"live-pill source-ind " + syncState + (window.team ? " team" : " sample")}
              aria-expanded={liveOpen}
              aria-label={"Data source: " + sourceText}
              title={sourceText}
              onClick={() => setLiveOpen(!liveOpen)}
            >
              <i className="source-dot" aria-hidden="true" />
              <span>{sourceText}</span>
            </button>
            {pendingUpdate && (
              <button
                type="button"
                className="live-pill warn"
                onClick={() => pullLatest(false)}
              >
                <RefreshCw size={16} aria-hidden="true" /> Updates available
              </button>
            )}
            {liveOpen && (
              <div
                className="live-popover"
                role="region"
                aria-label="Live data feeds"
              >
                <b>
                  {window.team
                    ? "Team workspace live feeds"
                    : "Offline standalone sandbox"}
                </b>
                <p>
                  {window.team
                    ? "Real-time multi-user sync is active via server events."
                    : "Browser-local sample data. Connect Team Mode for live ERP & DigiKey sync."}
                </p>
                {window.team && (
                  <ul>
                    <li>
                      <span>ERP</span>
                      <small>
                        {liveStatus?.erp?.enabled
                          ? `${liveStatus.erp.detail} · ${fmtSync(liveStatus.erp.lastSync)}`
                          : "Not configured"}
                      </small>
                    </li>
                    <li>
                      <span>DigiKey quotes</span>
                      <small>
                        {liveStatus?.digikey?.enabled
                          ? `${liveStatus.digikey.detail} · ${fmtSync(liveStatus.digikey.lastSync)}`
                          : "Not configured"}
                      </small>
                    </li>
                  </ul>
                )}
                {window.team && (
                  <div className="live-actions">
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => pullLatest(false)}
                    >
                      Refresh state
                    </button>
                    {canSync &&
                      (liveStatus?.erp?.enabled ||
                        liveStatus?.digikey?.enabled) && (
                        <button
                          type="button"
                          className="small go"
                          onClick={() => triggerLiveSync("all")}
                        >
                          Sync feeds now
                        </button>
                      )}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="masttools">
            <a
              className="plain notify"
              href="#inbox"
              title={alerts + " waiting for action"}
              aria-label={
                alerts > 0
                  ? `Notifications, ${alerts} waiting for action`
                  : "Notifications"
              }
            >
              <Bell size={16} aria-hidden="true" />
              {alerts > 0 && (
                <strong className="notify-count">{alerts}</strong>
              )}
            </a>
          </div>
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="identity identity-trigger"
                title={user.name + " · " + (user.approvalRole || user.role)}
              >
                <span className="face" aria-hidden="true">
                  {initials}
                </span>
                <span className="identity-text">
                  <b>{user.name}</b>{" "}
                  <small>
                    {user.approvalRole || user.role} ·{" "}
                    {window.team ? "Team" : "Demo"}
                  </small>
                </span>
                <span className="sr-only">, account and settings</span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="acct-menu"
                align="end"
                sideOffset={8}
                collisionPadding={8}
                onCloseAutoFocus={(e) => {
                  // The help drawer takes focus itself; do not pull it back.
                  if (helpFromMenu.current) {
                    e.preventDefault();
                    helpFromMenu.current = false;
                  }
                }}
              >
                <DropdownMenu.Label className="acct-who">
                  <b>{user.name}</b>
                  <small>
                    {user.approvalRole || user.role} ·{" "}
                    {window.team ? "Team workspace" : "Demo workspace"}
                  </small>
                </DropdownMenu.Label>
                <DropdownMenu.Separator className="acct-sep" />
                <DropdownMenu.Item
                  className="acct-item"
                  onSelect={() => {
                    helpFromMenu.current = true;
                    setHelp(true);
                  }}
                >
                  <HelpCircle size={16} aria-hidden="true" />
                  Help and shortcuts
                  <kbd className="acct-kbd">?</kbd>
                </DropdownMenu.Item>
                <DropdownMenu.CheckboxItem
                  className="acct-item"
                  checked={dense}
                  onCheckedChange={(v) => compact(v === true)}
                  onSelect={(e) => e.preventDefault()}
                >
                  {dense ? (
                    <Rows4 size={16} aria-hidden="true" />
                  ) : (
                    <Rows3 size={16} aria-hidden="true" />
                  )}
                  Compact rows
                  <DropdownMenu.ItemIndicator className="acct-check">
                    <Check size={16} aria-hidden="true" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.CheckboxItem
                  className="acct-item"
                  checked={dark}
                  onCheckedChange={(v) => theme(v === true)}
                  onSelect={(e) => e.preventDefault()}
                >
                  {dark ? (
                    <Moon size={16} aria-hidden="true" />
                  ) : (
                    <Sun size={16} aria-hidden="true" />
                  )}
                  Dark mode
                  <DropdownMenu.ItemIndicator className="acct-check">
                    <Check size={16} aria-hidden="true" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.Separator className="acct-sep" />
                {window.team ? (
                  <DropdownMenu.Item
                    className="acct-item"
                    onSelect={() =>
                      askConfirm({
                        title: "Sign out of the team workspace?",
                        body: "Your active session will end on this browser. Any saved changes remain in the team database.",
                        confirmLabel: "Sign out",
                        onConfirm: () =>
                          fetch("/logout", { method: "POST" }).then(() =>
                            location.reload(),
                          ),
                      })
                    }
                  >
                    <LogOut size={16} aria-hidden="true" />
                    Sign out
                  </DropdownMenu.Item>
                ) : (
                  <DropdownMenu.Group>
                    <DropdownMenu.Label className="acct-group">
                      Acting as
                    </DropdownMenu.Label>
                    <DropdownMenu.RadioGroup
                      value={user.id}
                      onValueChange={(id) =>
                        run(
                          "setUser",
                          { userId: id },
                          `Now acting as ${s.users.find((u) => u.id === id)?.name}.`,
                        )
                      }
                    >
                      {s.users.map((u) => (
                        <DropdownMenu.RadioItem
                          key={u.id}
                          value={u.id}
                          className="acct-item acct-person"
                        >
                          <span>
                            {u.name}
                            <small>
                              {u.role === "Approver" ? u.approvalRole : u.role}
                            </small>
                          </span>
                          <DropdownMenu.ItemIndicator className="acct-check">
                            <Check size={16} aria-hidden="true" />
                          </DropdownMenu.ItemIndicator>
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Group>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </header>
        <main className={"main view-" + key} id="main" tabIndex={-1}>
          {!["desk", "reports"].includes(key) && (
            <div className="trail">
              <a href="#desk">Overview</a>
              <ChevronRight size={16} />
              <span>{section}</span>
              <ChevronRight size={16} />
              <span>{active?.[1]}</span>
            </div>
          )}
          {families[primaryOf[key] || key] && (
            <nav className="family" aria-label="Related pages" ref={familyRef}>
              {families[primaryOf[key] || key].map(([id, label]) => (
                <a
                  key={id}
                  href={"#" + id}
                  aria-current={key === id ? "page" : undefined}
                >
                  {label}
                </a>
              ))}
            </nav>
          )}
          <div className="pagebody" key={h}>
          <FactorySwitch page={key}/>
          {s.hidden?.items.some(
            (id) => h === "item-" + id || h === "bom-" + id,
          ) && (
            <div className="note bad" role="status">
              <b>This product is restricted.</b> Its BOM, files, attributes and
              cost are hidden from you. Ask an Admin to add you under{" "}
              <a href="#access">Permissions</a>.
            </div>
          )}
          {needsParts(s, key) ? (
            <FirstParts page={key} />
          ) : edge ? (
            <EdgePage page={key} arg={arg} />
          ) : ["controls", "exposure"].includes(key) ? (
            <ControlPage page={key} />
          ) : custom.has(root) ? (
            <Workspace page={key} arg={arg} />
          ) : (
            el
          )}
          </div>
        </main>
      </div>
      {menu && (
        <MobilePanel active={primaryOf[key] || key} close={() => open(false)} />
      )}
      {search && <QuickSearch close={() => find(false)} />}
      <ActionDialog dialog={dialog} onClose={closeDialog} />
      <ConflictDialog
        conflict={conflict}
        onAcceptLatest={() =>
          conflict?.latestState
            ? replaceState(
                conflict.latestState,
                "Loaded latest workspace state.",
              )
            : pullLatest(false)
        }
        onDismiss={() => setConflict(null)}
      />
      <HelpDrawer open={help} onClose={() => setHelp(false)} />
      <StoryBar h={h} />
      {toast && (
        <div
          className={"toast " + toast.kind}
          role="status"
          onClick={() => setToast(null)}
        >
          {toast.text}
          {toast.undo && (
            <button
              type="button"
              className="toast-undo"
              onClick={(e) => {
                e.stopPropagation();
                toast.undo();
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
