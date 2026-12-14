import { useEffect, useRef, useState } from "react";
import {
  X,
  AlertTriangle,
  GraduationCap,
  BookOpen,
  BookMarked,
  Keyboard,
  RefreshCw,
} from "lucide-react";

export function ActionDialog({ dialog, onClose }) {
  const ref = useRef(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!dialog) return;
    setText(dialog.initialValue || "");
    setErr("");
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, [dialog]);

  if (!dialog) return null;

  const submit = (e) => {
    e?.preventDefault();
    if (dialog.mode === "prompt") {
      const trimmed = text.trim();
      const min = dialog.minLength || 1;
      if (trimmed.length < min) {
        setErr(
          min > 1
            ? `Please enter at least ${min} characters.`
            : "This field is required.",
        );
        return;
      }
      dialog.onConfirm?.(trimmed);
    } else {
      dialog.onConfirm?.(true);
    }
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className="action-dialog"
      aria-labelledby="action-dialog-title"
      aria-describedby="action-dialog-body"
      onCancel={(e) => {
        e.preventDefault();
        dialog.onCancel?.();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          dialog.onCancel?.();
          onClose();
        }
      }}
    >
      <form className="action-dialog-card" onSubmit={submit}>
        <div className="action-dialog-head">
          <h2 id="action-dialog-title">
            {dialog.tone === "danger" && (
              <AlertTriangle size={18} aria-hidden="true" />
            )}
            {dialog.title}
          </h2>
          <button
            type="button"
            className="plain"
            aria-label="Close dialog"
            onClick={() => {
              dialog.onCancel?.();
              onClose();
            }}
          >
            <X size={18} />
          </button>
        </div>
        <p id="action-dialog-body" className="action-dialog-body">
          {dialog.body}
        </p>
        {dialog.mode === "prompt" && (
          <label className="field">
            <span>{dialog.promptLabel || "Reason"}</span>
            <textarea
              autoFocus
              rows={3}
              value={text}
              placeholder={dialog.promptPlaceholder || "Enter details..."}
              onChange={(e) => {
                setText(e.target.value);
                if (err) setErr("");
              }}
            />
            {err && (
              <small role="alert" className="field-err">
                {err}
              </small>
            )}
          </label>
        )}
        <div className="action-dialog-foot">
          <button
            type="button"
            className="ghost"
            onClick={() => {
              dialog.onCancel?.();
              onClose();
            }}
          >
            {dialog.cancelLabel || "Cancel"}
          </button>
          <button
            type="submit"
            className={dialog.tone === "danger" ? "danger" : "go"}
            autoFocus={dialog.mode !== "prompt"}
          >
            {dialog.confirmLabel || "Confirm"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ConflictDialog({ conflict, onAcceptLatest, onDismiss }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!conflict) return;
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, [conflict]);

  if (!conflict) return null;

  return (
    <dialog
      ref={ref}
      className="action-dialog"
      aria-labelledby="conflict-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onDismiss();
      }}
    >
      <div className="action-dialog-card">
        <div className="action-dialog-head">
          <h2 id="conflict-dialog-title">
            <AlertTriangle size={18} aria-hidden="true" />
            Workspace updated by a teammate
          </h2>
          <button
            type="button"
            className="plain"
            aria-label="Close conflict dialog"
            onClick={onDismiss}
          >
            <X size={18} />
          </button>
        </div>
        <p className="action-dialog-body">
          <b>{conflict.changedBy || "Another teammate"}</b> saved{" "}
          <b>{conflict.changedAction || "a newer change"}</b>
          {conflict.changedAt
            ? ` at ${new Date(conflict.changedAt).toLocaleTimeString()}`
            : ""}
          . Your last edit was held back so nothing gets overwritten silently.
        </p>
        <div className="action-dialog-foot">
          <button type="button" className="ghost" onClick={onDismiss}>
            Keep viewing my screen
          </button>
          <button type="button" className="go" onClick={onAcceptLatest}>
            <RefreshCw size={15} /> Load latest state
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function HelpDrawer({ open, onClose }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, [open]);

  if (!open) return null;

  const jump = (hash) => {
    window.location.hash = hash;
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className="action-dialog help-drawer"
      aria-labelledby="help-drawer-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="action-dialog-card">
        <div className="action-dialog-head">
          <h2 id="help-drawer-title">Help, onboarding & shortcuts</h2>
          <button
            type="button"
            className="plain"
            aria-label="Close help"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <div className="help-links">
          <button type="button" className="help-item" onClick={() => jump("home")}>
            <GraduationCap size={18} />
            <div>
              <b>Training hub</b>
              <small>Guided role overview and operational walkthrough</small>
            </div>
          </button>
          <button type="button" className="help-item" onClick={() => jump("learn")}>
            <BookOpen size={18} />
            <div>
              <b>Interactive lessons</b>
              <small>Step-by-step ECR, ECO, sourcing and release drills</small>
            </div>
          </button>
          <button type="button" className="help-item" onClick={() => jump("guide")}>
            <BookMarked size={18} />
            <div>
              <b>PLM & ERP glossary</b>
              <small>Plain-language definitions for revisions, AML/AVL and effectivity</small>
            </div>
          </button>
        </div>
        <div className="help-shortcuts">
          <h3>
            <Keyboard size={15} aria-hidden="true" /> Keyboard shortcuts
          </h3>
          <ul>
            <li>
              <kbd>/</kbd> or <kbd>⌘ K</kbd> <span>Open global search</span>
            </li>
            <li>
              <kbd>?</kbd> <span>Open this help & shortcuts panel</span>
            </li>
            <li>
              <kbd>g</kbd> then <kbd>o</kbd> <kbd>s</kbd> <kbd>p</kbd> <kbd>b</kbd> <kbd>c</kbd> <kbd>q</kbd> <kbd>f</kbd> <kbd>r</kbd>{" "}
              <span>
                Jump to Overview, Supply plan, Parts, BOM, Changes, Quality,
                Documents or Reports
              </span>
            </li>
            <li>
              <kbd>Esc</kbd> <span>Close active dialog, drawer, or search</span>
            </li>
            <li>
              <kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd>{" "}
              <span>Step through search results or shortage rows</span>
            </li>
          </ul>
        </div>
      </div>
    </dialog>
  );
}
