// Actions on manufacturing BOMs: start, edit, explain, release, delete.
import { bomOf, canApproveAs, canEdit, currentRev, itemById, revById } from "./rules.js";
import { visible } from "./access.js";
import { plantById, plantName, plantRev } from "./plants.js";
import { mbomById, stampOf, mbomProblems } from "./mbom.js";

// Would adding `child` put `parent` inside itself?
function loops(s, parent, child, seen = new Set()) {
  if (child === parent) return true;
  if (seen.has(child)) return false;
  seen.add(child);
  const lists = (s.mboms || []).filter((m) => m.itemId === child).flatMap((m) => m.lines);
  const rev = currentRev(s, child);
  return [...(rev ? bomOf(s, rev.id) : []), ...lists].some((l) => loops(s, parent, l.childItemId, seen));
}

export const MBOM_KINDS = ["mbomCreate", "mbomLine", "mbomLeaveOut", "mbomReason", "mbomRelease", "mbomDelete"];

export function mbomOps(s, u, { kind, id, fields: f = {} }, fail, log) {
  const now = new Date().toISOString();
  const draftOnly = () => {
    if (!canEdit(u)) fail("An Engineer or Admin writes manufacturing BOMs.");
  };
  if (kind === "mbomCreate") {
    draftOnly();
    const item = itemById(s, f.item) || fail("Choose an assembly.");
    if (!plantById(s, f.plant)) fail("Choose a plant.");
    const rev = f.revId ? revById(s, f.revId) : plantRev(s, item.id, f.plant) || currentRev(s, item.id);
    const open = ["Released", "Pending"].includes(rev?.status) || (rev && plantRev(s, item.id, f.plant)?.id === rev.id);
    if (!open || rev.itemId !== item.id)
      fail("Start from a released revision, or from one waiting on an open ECO.");
    const eng = bomOf(s, rev.id);
    if (!eng.length) fail(`${item.id} Rev ${rev.rev} has no engineering BOM to start from.`);
    if (s.mboms?.some((m) => m.itemId === item.id && m.plant === f.plant && m.revId === rev.id && m.status === "Draft"))
      fail(`${plantName(s, f.plant)} already has a draft for Rev ${rev.rev}. Finish that one.`);
    // Carry the plant's own choices forward from its latest BOM, then apply what engineering changed.
    const last = (s.mboms || [])
      .filter((m) => m.itemId === item.id && m.plant === f.plant && m.status === "Released")
      .sort((a, b) => b.seq - a.seq)[0];
    s.seq.misc += 1;
    const seq = s.seq.misc;
    const before = new Map(last ? JSON.parse(last.stamp) : []);
    const mine = new Map((last?.lines || []).map((l) => [l.childItemId, l]));
    const lines = [],
      reasons = {};
    const keep = (part) => {
      if (last?.reasons?.[part]) reasons[part] = last.reasons[part];
    };
    let n = 0;
    const push = (childItemId, qty, from = {}) =>
      lines.push({ id: "ml" + seq + "-" + ++n, childItemId, qty, refDes: from.refDes || "", step: from.step || "", scrapPct: from.scrapPct || 0 });
    for (const l of eng) {
      const own = mine.get(l.childItemId);
      if (own) {
        const custom = own.qty !== before.get(l.childItemId) && before.get(l.childItemId) === l.qty;
        push(l.childItemId, custom ? own.qty : l.qty, { ...own, refDes: l.refDes });
        if (custom) keep(l.childItemId);
      } else if (last && before.has(l.childItemId) && l.qty > 0) keep(l.childItemId); // left out before, still left out
      else if (l.qty > 0) push(l.childItemId, l.qty, { refDes: l.refDes });
    }
    for (const l of last?.lines || [])
      if (!before.has(l.childItemId) && !eng.some((e) => e.childItemId === l.childItemId)) {
        push(l.childItemId, l.qty, l);
        keep(l.childItemId);
      }
    const m = {
      id: "MBOM-" + seq,
      seq,
      itemId: item.id,
      plant: f.plant,
      revId: rev.id,
      version: 1 + Math.max(0, ...(s.mboms || []).filter((x) => x.itemId === item.id && x.plant === f.plant).map((x) => x.version)),
      status: "Draft",
      stamp: stampOf(s, rev.id),
      lines,
      reasons,
      by: u.name,
      byId: u.id,
      at: now,
    };
    (s.mboms ??= []).unshift(m);
    log(s, u, "Manufacturing BOM started", m.id, `${item.id} Rev ${rev.rev} at ${f.plant}` + (last ? `, from ${last.id}` : ""));
    return m.id;
  }

  const m = mbomById(s, id) || fail("Manufacturing BOM not found.");
  if (!visible(s, u, m.itemId)) fail("This product is restricted.");
  if (m.status !== "Draft") fail("A released manufacturing BOM is locked. Start a new version to change it.");
  if (kind === "mbomRelease") {
    if (!canApproveAs(u, "Engineering")) fail("The Engineering approver or an Admin releases a manufacturing BOM.");
    if (m.byId === u.id) fail("Someone other than the author must release it.");
    const problems = mbomProblems(s, m);
    if (problems.length) fail("Fix these first: " + problems.join(" "));
    Object.assign(m, { status: "Released", releasedBy: u.name, releasedAt: now, stamp: stampOf(s, m.revId) });
    log(s, u, "Manufacturing BOM released", m.id, `${m.itemId} at ${m.plant}, version ${m.version}`);
    return m.id;
  }
  draftOnly();
  const reason = String(f.reason || "").trim();
  if (reason.length > 300) fail("Keep the reason under 300 characters.");
  if (kind === "mbomDelete") {
    s.mboms = s.mboms.filter((x) => x.id !== id);
    log(s, u, "Manufacturing BOM draft deleted", id, m.itemId);
    return id;
  }
  const part = f.part;
  if (!itemById(s, part) || !visible(s, u, part)) fail("Choose a part.");
  if (kind === "mbomReason") {
    if (!reason) fail("Enter a reason.");
    (m.reasons ??= {})[part] = reason;
  } else if (kind === "mbomLeaveOut") {
    if (!m.lines.some((l) => l.childItemId === part)) fail(`${part} is not on this BOM.`);
    m.lines = m.lines.filter((l) => l.childItemId !== part);
    if (reason) (m.reasons ??= {})[part] = reason;
    else delete m.reasons?.[part];
  } else if (kind === "mbomLine") {
    if (loops(s, m.itemId, part)) fail(`${part} contains ${m.itemId}, so this would make a loop.`);
    const old = m.lines.find((l) => l.childItemId === part);
    const qty = "qty" in f ? (f.qty === "" ? NaN : Number(f.qty)) : old?.qty;
    const uom = currentRev(s, part)?.uom;
    if (!Number.isFinite(qty) || qty <= 0) fail("Enter a quantity above zero.");
    if (["ea", "set"].includes(uom) && !Number.isInteger(qty)) fail(`${part} is counted in whole units (${uom}). Use the scrap allowance for losses.`);
    const scrapPct = "scrapPct" in f ? Number(f.scrapPct || 0) : old?.scrapPct || 0;
    if (!Number.isFinite(scrapPct) || scrapPct < 0 || scrapPct > 50) fail("Scrap allowance is between 0 and 50 percent.");
    const step = "step" in f ? String(f.step || "").trim().slice(0, 60) : old?.step || "";
    if (old) Object.assign(old, { qty, scrapPct, step });
    else {
      s.seq.misc += 1;
      m.lines.push({ id: "ml" + s.seq.misc, childItemId: part, qty, refDes: "", step, scrapPct });
    }
    if (reason) (m.reasons ??= {})[part] = reason;
  } else fail("Unknown manufacturing BOM action.");
  m.stamp = stampOf(s, m.revId);
  log(s, u, "Manufacturing BOM edited", m.id, part + (reason ? ": " + reason : ""));
  return m.id;
}
