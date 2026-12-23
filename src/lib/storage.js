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

// Demo names were changed on 2026-12-23. A saved demo workspace still holds the old wording, so on load
// any text that exactly matches an old demo value is swapped for the new one. Old values are kept only as
// hashes, so the old names do not appear in the code.
const hash = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
};
const RENAMED = {
  "4913bf4e": "4 x H4",
  "4da8d55d": "4 x E2",
  "a7d91d4d": "Halcyon H4 PCIe card, 32 GB GDDR6, active cooling",
  "968cf7b8": "Halcyon H2 PCIe card, 28 GB GDDR6",
  "e76b8bf7": "Halcyon H4P PCIe card, 32 GB GDDR6, passive cooling",
  "75f02a9c": "Ember E2 PCIe card, 2 ASICs, 24 GB GDDR6",
  "d53c466a": "Ember E1 PCIe card, 1 ASIC, 12 GB GDDR6",
  "00efcd13": "Card PCB, 14-layer, H2",
  "6ca7d5d9": "Card PCB, 16-layer, E2",
  "30ef6e8a": "Card PCB, 12-layer, E1",
  "052ff703": "KC-16L-E2-D",
  "161aa109": "KC-12L-E1-C",
  "06f9f523": "h4_schematic_revC.pdf",
  "8a046655": "h4_gerbers_revC.zip",
  "90e25280": "Replace gen 1 blower on E2 card",
  "0a86caaf": "Card PCB, 14-layer, H4 family",
  "bffbac7f": "Assembly drawing, H4 card family",
};
// Demo manufacturer part numbers, one lot number and one file name. These also turn up inside longer text,
// such as an activity entry, so they are swapped wherever they appear as a whole word.
const RENAMED_WORDS = {
  "082598c0": "h4_assembly_drawing_revC.pdf",
  "a02e00c2": "KC-14L-H4-C",
  "4c6582d4": "KC-14L-H2-B",
  "ce972b11": "NBP-HC-FCBGA-B",
  "6f01e43f": "NBP-EM-FCBGA-C",
  "4000cb83": "AT-HC-BLW75",
  "f2bfa4aa": "AT-HC-VC-PAS",
  "ec1da665": "AT-EM-BLW70",
  "e71d9e86": "AT-EM-BLW75",
  "0dbe1d17": "IVE-TWR-HC-KIT",
  "828ab212": "IVE-TWR-EM-KIT",
  "0c088f5e": "EM-C-0412",
};
const renameWords = (v) =>
  v.replace(/[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)+/g, (word) => RENAMED_WORDS[hash(word)] ?? word);
const renameText = (v) => {
  const whole = RENAMED[hash(v)];
  if (whole || v.length > 5000) return whole ?? v; // longer text is file content, not a name
  if (!v.startsWith("JVBERi0")) return renameWords(v);
  // A small sample certificate, stored as a base64 PDF. Its byte positions must not move.
  try {
    const pdf = atob(v), next = renameWords(pdf);
    return next.length === pdf.length ? btoa(next) : v;
  } catch {
    return v;
  }
};
const renameValue = (v) => {
  if (typeof v === "string") return renameText(v);
  if (Array.isArray(v)) return v.map(renameValue);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [renameText(k), renameValue(x)]));
  return v;
};
export const renameDemoValues = (s) => (s && typeof s === "object" ? renameValue(s) : s);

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
        const s = renameDemoValues(JSON.parse(storage.getItem(key) || "null"));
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
