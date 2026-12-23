import { roleOf, visible } from "./access.js";
export function eligible(s, r, f) {
  if (
    !r ||
    r.type !== "Request" ||
    r.state === "Closed" ||
    !r.supplier ||
    !r.item ||
    !f?.data ||
    f.lock ||
    f.supersededBy ||
    f.ownerType !== "revision" ||
    s.access?.restricted?.[r.item]
  )
    return false;
  const rev = s.revisions.find((x) => x.id === f.ownerId);
  return rev?.itemId === r.item && ["Released", "Superseded"].includes(rev.status);
}
export function downloadFor(s, r, supplier, now = Date.now()) {
  const grant = s.fileGrants?.[r?.id];
  if (
    !grant ||
    grant.supplier !== supplier ||
    r.supplier !== supplier ||
    grant.item !== r.item ||
    !(Date.parse(grant.until) > now)
  )
    return;
  const f = s.files.find((x) => x.id === grant.file);
  if (eligible(s, r, f)) return f;
}
export function share(s, user, { id, fields }, fail, log) {
  const r = s.records?.find((x) => x.id === id && x.type === "Request");
  if (
    !["Admin", "Supply Chain"].includes(roleOf(user)) ||
    !r ||
    !visible(s, user, r.item)
  )
    fail("Select a supplier request as Supply Chain or Admin.");
  s.fileGrants ??= {};
  if (fields?.revoke === true) {
    delete s.fileGrants[id];
    log(s, user, "Supplier file revoked", id, r.supplier);
    return;
  }
  const f = s.files.find((x) => x.id === fields?.file);
  if (!eligible(s, r, f) || ![1, 7, 30].includes(fields?.days))
    fail(
      "Choose a checked-in file on a released, unrestricted revision and a valid duration.",
    );
  const until = new Date(Date.now() + fields.days * 86400000).toISOString();
  s.fileGrants[id] = {
    file: f.id,
    until,
    supplier: r.supplier,
    item: r.item,
    by: user.id,
  };
  log(
    s,
    user,
    "Supplier file granted",
    id,
    [r.supplier, f.id, until].join(" · "),
  );
}
