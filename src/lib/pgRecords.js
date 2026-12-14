// Keep ordered IDs in the manifest. Text preserves the original audit digest.
const tables = [
  "items",
  "revisions",
  "bomLines",
  "changes",
  "files",
  "stock",
  "buildPlan",
];
export async function transaction(db, fn, readOnly = false) {
  const client =
    db.connect && !db.release && "totalCount" in db ? await db.connect() : db;
  try {
    await client.query(
      readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN",
    );
    try {
      const value = await fn(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    if (client !== db) client.release();
  }
}
export async function persist(db, state, create) {
  if (create)
    await db.query(`CREATE TABLE boxy_records(
 collection text NOT NULL, id text NOT NULL, item_id text, parent_revision text,
 version bigint NOT NULL, body text NOT NULL, PRIMARY KEY(collection,id));
 CREATE INDEX boxy_by_item ON boxy_records(item_id);
 CREATE INDEX boxy_by_revision ON boxy_records(parent_revision)`);
  const manifest = { ...state },
    rows = [];
  for (const collection of tables) {
    const source = state[collection];
    if (!source) continue;
    const ids = [];
    for (const [key, value] of Object.entries(source)) {
      const id =
        collection === "stock"
          ? key
          : collection === "buildPlan"
            ? value.itemId
            : value.id;
      if (typeof id !== "string" || !id)
        throw Error("Invalid record key in " + collection);
      ids.push(id);
      rows.push({
        collection,
        id,
        item_id:
          value.itemId ??
          value.childItemId ??
          (collection === "stock" ? id : null),
        parent_revision:
          value.parentRevId ??
          (value.ownerType === "revision" ? value.ownerId : null),
        body: JSON.stringify(value),
      });
    }
    manifest[collection] = ids;
  }
  await db.query(
    `WITH incoming AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS t(collection text,id text,item_id text,parent_revision text,body text)),
 removed AS (DELETE FROM boxy_records r WHERE NOT EXISTS (SELECT FROM incoming i WHERE i.collection=r.collection AND i.id=r.id))
 INSERT INTO boxy_records AS r SELECT collection,id,item_id,parent_revision,$2,body FROM incoming
 ON CONFLICT(collection,id) DO UPDATE SET body=excluded.body,version=excluded.version,item_id=excluded.item_id,parent_revision=excluded.parent_revision
 WHERE r.body IS DISTINCT FROM excluded.body`,
    [JSON.stringify(rows), state.serial || 0],
  );
  return JSON.stringify({ format: "records-v1", manifest });
}
export async function hydrate(db, raw) {
  const data = JSON.parse(raw);
  if (data.format !== "records-v1") return data;
  const state = data.manifest,
    map = new Map();
  for (const row of (
    await db.query("SELECT collection,id,body FROM boxy_records")
  ).rows)
    map.set(row.collection + "/" + row.id, row.body);
  for (const key of tables) {
    if (!state[key]) continue;
    const entries = state[key].map((id) => [
      id,
      JSON.parse(map.get(key + "/" + id)),
    ]);
    state[key] =
      key === "stock" ? Object.fromEntries(entries) : entries.map((x) => x[1]);
  }
  return state;
}
