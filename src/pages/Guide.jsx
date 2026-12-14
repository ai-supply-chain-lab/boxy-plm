import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useState } from "react";
import {
  BookOpen,
  Search,
  ArrowRight,
  Route,
  GraduationCap,
} from "lucide-react";
import { Link, ItemLink, ChangeLink } from "../components/ui.jsx";

const terms = [
  [
    "Item",
    "Anything with a part number: a chip, a capacitor, a board, a whole workstation, a firmware image or a drawing.",
    <ItemLink id="410-00012" />,
  ],
  [
    "Part number",
    "The permanent ID of an item. It never changes, even when the design does. The first three digits tell you the category (320 = power ICs).",
    <ItemLink id="320-00310" />,
  ],
  [
    "Revision",
    "A version of an item, shown as a letter. Only one revision is released (in use) at a time. Older ones are kept as history.",
    <ItemLink id="200-00031" />,
  ],
  [
    "BOM",
    "Bill of materials: the recipe. Which child items, and how many, go into a parent.",
    <Link to="bom-200-00021">h150a card BOM</Link>,
  ],
  [
    "Multi-level BOM",
    "A BOM whose children have their own BOMs. The workstation contains cards, and each card contains chips.",
    <Link to="bom-100-00010">Workstation tree</Link>,
  ],
  [
    "Where-used",
    "The reverse of a BOM: every parent that uses a part. You check it before changing anything.",
    <ItemLink id="310-00201" />,
  ],
  [
    "Lifecycle state",
    "In Design, Prototype, Production, Not for New Design, Obsolete. Our own status: it says where the part may be used. Not for New Design parts are still bought for existing products.",
    null,
  ],
  [
    "Effective date",
    "The day purchasing and the factory switch to the new revision. The planner uses the revision effective on the build date.",
    null,
  ],
  [
    "Last-time buy",
    "The final order placed before a manufacturer stops making a part. Sized as remaining need minus stock, rounded up to the order multiple.",
    null,
  ],
  [
    "ECR",
    'Engineering change request: a proposal. "This should change, here is why." No design edits yet.',
    <ChangeLink id="ECR-0012" />,
  ],
  [
    "ECO",
    "Engineering change order. Once approved, this is the package that creates new revisions and edits BOMs.",
    <ChangeLink id="ECO-0005" />,
  ],
  [
    "Redline",
    "A marked-up view of what an ECO changes: additions in green, removals struck through.",
    <ChangeLink id="ECO-0005" />,
  ],
  [
    "AML",
    "Approved manufacturer list: which manufacturer part numbers may be used for our part number.",
    <ItemLink id="310-00201" />,
  ],
  [
    "AVL",
    "Approved vendor list: which suppliers we may buy each manufacturer part from, at what price and lead time.",
    <ItemLink id="310-00201" />,
  ],
  [
    "EOL / NRND",
    "End of life / not recommended for new design: the manufacturer is stopping or winding down a part.",
    <ItemLink id="320-00310" />,
  ],
  [
    "CAPA",
    "Corrective and preventive action. Track an issue, identify its cause and verify the fix.",
    <Link to="quality">Quality records</Link>,
  ],
  [
    "Disposition",
    "What happens to stock already on hand when a change releases: use it up, scrap it or rework it.",
    null,
  ],
];

const steps = [
  [
    "Raise a request",
    "Record the problem and link the affected part.",
    "change-ECR-0012",
  ],
  [
    "Create a change order",
    "Propose the next revision for each affected item.",
    "change-ECO-0005",
  ],
  [
    "Edit the revision",
    "Review the redlines while production uses the released design.",
  ],
  [
    "Check for blockers",
    "Resolve lifecycle conflicts and missing information.",
  ],
  [
    "Collect approvals",
    "Engineering, Supply Chain and Quality review the package.",
  ],
  [
    "Release the change",
    "Check the effective date and decide what happens to old stock.",
  ],
];
const areas = ["Product", "Changes", "Sourcing", "Quality"];
const topic = (i) => [0, 0, 0, 0, 0, 0, 0, 1, 2, 1, 1, 1, 2, 2, 2, 3, 1][i];
export default function Guide() {
  const [text, search] = useState(""),
    [tab, select] = useState("All");
  const query = text.trim().toLowerCase();
  const exact = terms.some(([t]) => t.toLowerCase() === query);
  const rows = terms.filter(
    ([t, d], i) =>
      (tab === "All" || tab === areas[topic(i)]) &&
      (exact
        ? t.toLowerCase() === query
        : (t + " " + d).toLowerCase().includes(query)),
  );
  return (
    <>
      <div className="page-head">
        <div>
          <h1>PLM glossary</h1>
          <p className="muted">
            Look up a term or open an example in your workspace.
          </p>
        </div>
        <Link className="btn" to="learn">
          <GraduationCap size={18} />
          Start lessons
        </Link>
      </div>
      <div className="reference">
        <section className="surface terms">
          <div className="sectiontitle">
            <h2>
              <BookOpen size={18} /> Terms{" "}
              <span className="count">{rows.length}</span>
            </h2>
            <div className="rowsearch">
              <Search size={16} />
              <Input
                aria-label="Search glossary"
                type="search"
                placeholder="Find a term…"
                value={text}
                onChange={(e) => search(e.target.value)}
              />
            </div>
          </div>
          <div className="viewtabs">
            {["All", ...areas].map((a) => (
              <Button
                key={a}
                aria-pressed={tab === a}
                onClick={() => select(a)}
              >
                {a}
              </Button>
            ))}
          </div>
          <dl>
            {rows.map(([t, d, l]) => (
              <div key={t}>
                <dt>{t}</dt>
                <dd>
                  {d}
                  {l && (
                    <div>
                      {l}
                      <ArrowRight size={13} />
                    </div>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {!rows.length && (
            <div className="emptystate" role="status">
              <h3>No terms found</h3>
              <Button variant="outline"
                className="ghost"
                onClick={() => {
                  search("");
                  select("All");
                }}
              >
                Show all terms
              </Button>
            </div>
          )}
        </section>
        <div className="sidecards">
          <section className="surface steps">
            <div className="sectiontitle">
              <h2>
                <Route size={18} /> How a change flows
              </h2>
            </div>
            <ol>
              {steps.map(([name, desc, link], i) => (
                <li key={name}>
                  <span>{i + 1}</span>
                  <div>
                    <b>{link ? <Link to={link}>{name}</Link> : name}</b>
                    <p>{desc}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link to="changes" className="footerlink">
              See changes <ArrowRight size={15} />
            </Link>
          </section>
          <section className="surface locationnote">
            <h3>{window.team ? "Team workspace" : "Local demo"}</h3>
            <p>
              {window.team
                ? "Edits are shared through the team server. Your account determines which actions are available."
                : "Changes stay in this browser on this device. Download a backup before switching browsers or resetting your data."}
            </p>
            <Link to="audit">Activity &amp; backup →</Link>
          </section>
        </div>
      </div>
    </>
  );
}
