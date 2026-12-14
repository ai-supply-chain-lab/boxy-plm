import {buildManufacturing} from "../data/manufacturing.js"
import {factoryMode} from "./storage.js"
const newWorkspace=()=>factoryMode?buildManufacturing():buildSeed()
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { redact } from "./access.js";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { localAdapter, remoteAdapter, WORKSPACE_KEY } from "./storage.js";

const local = localAdapter();
const remote = remoteAdapter();
const Ctx = createContext(null);

function load() {
  if (window.team) return window.team.state;
  return local.load() || newWorkspace();
}

// Actions the user can take back from the toast (single-user demo mode only).
const UNDOABLE = (name, payload) =>
  ["setBuildQty", "removeBomLine", "updateBomLine", "addBomLine", "removeAffected", "addAffected", "removeAml", "removeAvl", "removeFile", "setStock"].includes(name) ||
  (name === "operation" && payload?.kind === "schedule");

// The action that cancels another, worked out from the state before it ran. Used for undo in team mode,
// where the server owns the state and a snapshot restore would overwrite other people's work.
const pick = (obj, keys) =>
  Object.fromEntries(keys.map((k) => [k, obj?.[k] ?? ""]));
export function inverse(prev, name, p) {
  switch (name) {
    case "setBuildQty": {
      const b = prev.buildPlan.find((x) => x.itemId === p.itemId);
      return b && ["setBuildQty", { itemId: p.itemId, qty: b.qty }];
    }
    case "operation": {
      if (p?.kind !== "schedule") return null;
      const b = prev.buildPlan.find((x) => x.itemId === p.id);
      return b && ["operation", { kind: "schedule", id: p.id, fields: { date: b.date } }];
    }
    case "setStock":
      return ["setStock", { itemId: p.itemId, patch: pick(prev.stock[p.itemId] || { onHand: 0, onOrder: 0 }, Object.keys(p.patch || {})) }];
    case "updateBomLine": {
      const l = prev.bomLines.find((x) => x.id === p.lineId);
      return l && ["updateBomLine", { lineId: p.lineId, patch: pick(l, Object.keys(p.patch || {})) }];
    }
    case "removeBomLine": {
      const l = prev.bomLines.find((x) => x.id === p.lineId);
      return l && ["addBomLine", { revId: l.parentRevId, childItemId: l.childItemId, qty: l.qty, refDes: l.refDes }];
    }
    case "removeAffected":
      return ["addAffected", { changeId: p.changeId, itemId: p.itemId }];
    case "addAffected":
      return ["removeAffected", { changeId: p.changeId, itemId: p.itemId }];
    default:
      return null;
  }
}

export function StoreProvider({ children }) {
  const [state, setState] = useState(load);
  const [toast, setToast] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [syncState, setSyncState] = useState(() =>
    window.team ? "live" : "local",
  );
  const [liveStatus, setLiveStatus] = useState(
    () => window.team?.live || { erp: null, digikey: null },
  );
  const [pendingUpdate, setPendingUpdate] = useState(null);
  const timer = useRef();
  const dirtyRef = useRef(false);
  const queueRef = useRef(Promise.resolve());
  const inflightRef = useRef(0);

  const notify = useCallback((text, kind = "ok", opts) => {
    setToast({ text, kind, id: Date.now(), undo: opts?.undo });
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => setToast(null),
      kind === "error" ? 7000 : opts?.undo ? 10000 : 3200,
    );
  }, []);

  const askConfirm = useCallback((opts) => {
    setDialog({ mode: "confirm", ...opts });
  }, []);

  const askPrompt = useCallback((opts) => {
    setDialog({ mode: "prompt", ...opts });
  }, []);

  const closeDialog = useCallback(() => setDialog(null), []);

  const setDirty = useCallback((flag) => {
    dirtyRef.current = !!flag;
  }, []);

  const ref = useRef(state);
  ref.current = state;

  const replaceState = useCallback((nextState, okText) => {
    if (!nextState) return;
    ref.current = nextState;
    setState(nextState);
    setPendingUpdate(null);
    setConflict(null);
    if (window.team) setSyncState("live");
    if (okText) notify(okText);
  }, [notify]);

  const pullLatest = useCallback(async (quiet = false) => {
    if (!window.team) return;
    try {
      const res = await fetch("/live/state", { cache: "no-store" });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (data.state) {
        ref.current = data.state;
        setState(data.state);
      }
      if (data.live) setLiveStatus(data.live);
      setPendingUpdate(null);
      setConflict(null);
      setSyncState("live");
      if (!quiet) notify("Workspace synced with latest updates.");
    } catch {
      setSyncState("offline");
      if (!quiet) notify("Unable to refresh live workspace state.", "error");
    }
  }, [notify]);

  const triggerLiveSync = useCallback(
    async (source = "all") => {
      if (!window.team) return null;
      setSyncState("saving");
      try {
        const res = await fetch("/live/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source }),
        });
        const data = await res.json();
        if (!res.ok) throw Error(data.error || "Live sync failed");
        if (data.state) {
          ref.current = data.state;
          setState(data.state);
        }
        if (data.live) setLiveStatus(data.live);
        setSyncState("live");
        notify("Live feeds refreshed.");
        return data;
      } catch (e) {
        setSyncState("live");
        notify(e?.message || "Live sync failed.", "error");
        return null;
      }
    },
    [notify],
  );

  // Real-time SSE live event stream in Team Mode
  useEffect(() => {
    if (!window.team || typeof EventSource === "undefined") return;
    const es = new EventSource("/events");
    es.onmessage = (e) => {
      // only a malformed event is skipped; a fault in handling one is not hidden
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        console.warn("Skipped a malformed live event.");
        return;
      }
      {
        if (msg.type === "connected") {
          setSyncState("live");
          if (msg.live) setLiveStatus(msg.live);
          return;
        }
        if (msg.type === "feed.synced") {
          setLiveStatus((prev) => ({
            ...prev,
            [msg.source]: {
              ...(prev?.[msg.source] || {}),
              enabled: true,
              lastSync: msg.syncedAt,
              ok: msg.ok,
              detail: msg.detail,
            },
          }));
          if (msg.serial && msg.serial > (ref.current.serial || 0)) {
            if (dirtyRef.current) setPendingUpdate(msg);
            else pullLatest(true);
          }
          return;
        }
        if (
          msg.type === "workspace.updated" &&
          msg.serial > (ref.current.serial || 0) &&
          inflightRef.current === 0
        ) {
          if (dirtyRef.current) setPendingUpdate(msg);
          else pullLatest(true);
        }
      }
    };
    es.onerror = () => setSyncState("offline");
    return () => es.close();
  }, [pullLatest]);

  // Non-blocking optimistic action runner in Team Mode + localStorage in Standalone Mode
  const run = useCallback(
    (name, payload, okText, proof) => {
      const prev = ref.current;
      if (window.team) {
        const local = apply(prev, name, payload);
        if (local.error) {
          notify(local.error, "error");
          return undefined;
        }
        const prevSerial = prev.serial || 0;
        ref.current = local.state;
        setState(local.state);
        inflightRef.current += 1;
        setSyncState("saving");
        queueRef.current = queueRef.current.then(async () => {
          try {
            const out = await remote.save(prev, name, payload, proof);
            if (out.conflict) {
              ref.current = prev;
              setState(prev);
              setConflict(out.conflict);
              setSyncState("conflict");
              return;
            }
            if (out.error) {
              ref.current = prev;
              setState(prev);
              setSyncState(out.offline ? "offline" : "live");
              notify(out.error, "error");
              return;
            }
            ref.current = out.state;
            setState(out.state);
            setSyncState("live");
            const inv =
              okText !== "Undone." && UNDOABLE(name, payload)
                ? inverse(prev, name, payload)
                : null;
            if (inv)
              notify(okText || "Done.", "ok", {
                undo: () => run(inv[0], inv[1], "Undone."),
              });
            else if (okText) notify(okText);
          } finally {
            inflightRef.current = Math.max(0, inflightRef.current - 1);
          }
        });
        return local.result ?? true;
      }

      const r = apply(prev, name, payload);
      if (r.error) {
        notify(r.error, "error");
        return undefined;
      }
      const saved = local.save(prev, r.state);
      if (saved.error) {
        notify(saved.error, "error");
        return undefined;
      }
      ref.current = r.state;
      setState(r.state);
      if (UNDOABLE(name, payload)) {
        const next = r.state;
        notify(okText || "Done.", "ok", {
          undo: () => {
            if (ref.current !== next) {
              notify("Cannot undo: something else changed since.", "error");
              return;
            }
            local.restore(prev); // if storage refuses, the in-memory undo still works
            ref.current = prev;
            setState(prev);
            notify("Undone.");
          },
        });
      } else if (okText) notify(okText);
      return r.result ?? true;
    },
    [notify],
  );

  const reset = useCallback(() => {
    if (window.team) return;
    askConfirm({
      title: "Reset local demo workspace?",
      body: factoryMode?"Reset only the manufacturing demo. Download a backup first to preserve changes. The starter workspace is unaffected.":"This clears all local edits and uploaded demo files and restores the 41-part starting seed. Download a backup from Activity & backup first if you want to keep your changes.",
      confirmLabel: "Reset demo data",
      tone: "danger",
      onConfirm: () => {
        const s = newWorkspace();
        s.serial = (ref.current.serial || 0) + 1;
        if(!local.restore(s))return notify("Unable to reset. Check browser storage.","error");
        ref.current = s;
        setState(s);
        notify("Demo data reset to the starting point.");
      },
    });
  }, [askConfirm, notify]);

  const user = state.users.find((u) => u.id === state.currentUserId);
  // Pages only ever see what this person's role allows. Actions still run on the
  // full record: here in the standalone demo, on the server in team mode.
  const view = useMemo(() => redact(state, user), [state, user]);
  return (
    <Ctx.Provider
      value={{
        s: view,
        user,
        run,
        reset,
        notify,
        toast,
        setToast,
        dialog,
        askConfirm,
        askPrompt,
        closeDialog,
        conflict,
        setConflict,
        replaceState,
        syncState,
        liveStatus,
        pendingUpdate,
        pullLatest,
        triggerLiveSync,
        setDirty,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const useStore = () => useContext(Ctx);
