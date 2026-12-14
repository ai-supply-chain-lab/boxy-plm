import { useEffect, useId, useRef } from "react";
import { useStore } from "../lib/store.jsx";

/**
 * Warns before leaving a page that holds unsaved work: closing the tab, or following any link.
 * Render it inside a form page: <UnsavedGuard dirty={title !== ""} what="this change request" />
 * Several guards can be on one page; they share one listener and one dialog.
 */
const dirtyPages = new Map(); // id -> what
let installed = false;
let ask = null;
let current = typeof window !== "undefined" ? window.location.hash : "";
let skip = false;

export const hasUnsaved = () => dirtyPages.size > 0;

function install() {
  if (installed) return;
  installed = true;
  window.addEventListener("beforeunload", (e) => {
    if (!dirtyPages.size) return;
    e.preventDefault();
    e.returnValue = "";
  });
  window.addEventListener("hashchange", () => {
    const target = window.location.hash;
    if (skip) {
      skip = false;
      current = target;
      return;
    }
    if (!dirtyPages.size || target === current || !ask) {
      current = target;
      return;
    }
    const what = [...new Set(dirtyPages.values())].join(" and ");
    skip = true;
    window.location.hash = current;
    ask({
      title: "Leave without saving?",
      body: `You have unsaved changes in ${what}. If you leave now they are lost.`,
      confirmLabel: "Leave and discard",
      onConfirm: () => {
        dirtyPages.clear();
        skip = true;
        window.location.hash = target;
      },
    });
  });
}

export function UnsavedGuard({ dirty, what = "this form" }) {
  const { askConfirm } = useStore();
  const id = useId();
  const first = useRef(true);
  ask = askConfirm;
  if (first.current) {
    first.current = false;
    current = window.location.hash;
  }
  useEffect(() => {
    install();
    if (dirty) dirtyPages.set(id, what);
    else dirtyPages.delete(id);
    return () => {
      dirtyPages.delete(id);
    };
  }, [dirty, what, id]);
  if (!dirty) return null;
  return (
    <div className="unsaved" role="status">
      <b>Unsaved changes.</b> Save or cancel before you leave {what}.
    </div>
  );
}
