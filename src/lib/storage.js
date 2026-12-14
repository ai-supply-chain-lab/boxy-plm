import { baseRecord } from "./concurrency.js";
/**
 * Where the workspace is kept. The app talks to one of two adapters, never to
 * localStorage or fetch directly, so the rules for saving live in one place:
 *
 *   local  - this browser only (demo mode, single person)
 *   remote - the team or hosted server, which is the source of truth
 *
 * Both answer a save with one of: { state } saved, { error } refused,
 * { conflict } someone else saved first, { offline } the server could not be reached.
 */
/** The app was called Lattice before it became Boxy PLM. Copy anything a
 * browser saved under the old "lattice-" keys to the new "boxy-" keys once, so
 * nobody loses a workspace, lesson progress or saved view. Old keys are left
 * in place as a fallback. */
export function migrateLegacyKeys(store = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!store) return 0;
  let copied = 0;
  const keys = [];
  for (let i = 0; i < store.length; i++) keys.push(store.key(i));
  for (const old of keys) {
    if (!old || !old.startsWith("lattice")) continue;
    const next = "boxy" + old.slice("lattice".length);
    if (store.getItem(next) !== null) continue;
    store.setItem(next, store.getItem(old));
    copied++;
  }
  return copied;
}
try {
  migrateLegacyKeys();
} catch (e) {
  console.warn("Could not copy saved data from the old Lattice keys.", e);
}

const mode=typeof window!=="undefined"?new URLSearchParams(window.location.search).get("demo"):null
export const factoryMode=typeof window!=="undefined"&&!window.team&&(mode==="manufacturing"||(!mode&&!!document.querySelector('meta[name="boxy-manufacturing"]')))
export const WORKSPACE_KEY = factoryMode?"boxy-factory-demo-1":"boxy-pilot-1";

const looksLikeWorkspace = (s) =>
  s?.version === 2 &&
  Array.isArray(s.items) &&
  Array.isArray(s.buildPlan) &&
  !!s.stock;

export function localAdapter(
  storage = globalThis.localStorage,
  key = WORKSPACE_KEY,
) {
  return {
    kind: "local",
    load() {
      try {
        const s = JSON.parse(storage.getItem(key) || "null");
        return looksLikeWorkspace(s) ? s : null;
      } catch {
        return null; // storage blocked or damaged: the caller falls back to the seed
      }
    },
    /** Save `next`, which was computed from `prev`. */
    save(prev, next) {
      try {
        const saved = JSON.parse(storage.getItem(key) || "null");
        if (saved && (saved.serial || 0) !== (prev.serial || 0))
          return {
            error: "Another tab changed this plan. Reload before saving.",
          };
        storage.setItem(key, JSON.stringify(next));
        return { state: next };
      } catch {
        return {
          error:
            "Save failed. Check browser storage quota and file size. Your previous data is unchanged.",
        };
      }
    },
    /** Put an earlier state back (undo, reset). */
    restore(state) {
      try {
        storage.setItem(key, JSON.stringify(state));
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function remoteAdapter(fetchImpl = (...a) => globalThis.fetch(...a)) {
  return {
    kind: "remote",
    async save(prev, name, payload, proof) {
      try {
        const res = await fetchImpl("/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serial: prev.serial || 0,
            baseRecord: baseRecord(prev, name, payload),
            name,
            payload,
            proof,
          }),
        });
        const r = await res.json();
        if (res.status === 409 && r.conflict) return { conflict: r };
        if (!res.ok || r.error || !r.state)
          return {
            error:
              r.error ||
              "Save failed. Check session, permissions and file size. Your previous data is unchanged.",
          };
        return { state: r.state };
      } catch {
        return {
          offline: true,
          error:
            "Connection lost while saving. Your previous data is unchanged.",
        };
      }
    },
  };
}
