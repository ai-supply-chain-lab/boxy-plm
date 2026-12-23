import { useStore } from "../lib/store.jsx";
import { itemFields, changeFields, optionsOf } from "../lib/fields.js";
import { Field, EditText } from "./ui.jsx";
import { Input } from "./kit/input";
import "./builder.css";

const hintOf = (f) => {
  const range = [f.min != null && "from " + f.min, f.max != null && "up to " + f.max].filter(Boolean).join(" ");
  return [f.help, range && "Allowed: " + range + "."].filter(Boolean).join(" ");
};
const labelOf = (f) => <>{f.name}{f.required && <em className="cf-req"> needed to submit</em>}</>;

/** One custom field. With `live` it reports every keystroke, for a form that saves at the end. */
export function FieldInput({ f, value, disabled, onSave, live }) {
  const list = ["choice", "yesno"].includes(f.type);
  const kind = f.type === "number" ? "number" : f.type === "date" ? "date" : "text";
  // a stored answer that is no longer on the list still has to be visible
  const options = list ? [...new Set([...optionsOf(f), ...(value ? [value] : [])])] : [];
  return (
    <Field label={labelOf(f)} hint={hintOf(f)}>
      {list && !disabled ? (
        <select aria-label={f.name} value={value ?? ""} onChange={(e) => onSave(e.target.value)}>
          <option value="">Not filled in</option>
          {options.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : live ? (
        <Input aria-label={f.name} type={kind} step="any" value={value ?? ""} onChange={(e) => onSave(e.target.value)} />
      ) : (
        <EditText ariaLabel={f.name} type={kind} value={value ?? ""} disabled={disabled} onSave={onSave} />
      )}
    </Field>
  );
}

export function ItemCustomFields({ category, attrs, editable, onChange, live }) {
  const { s } = useStore();
  return itemFields(s, category).map((f) => (
    <FieldInput key={f.id} f={f} value={attrs?.[f.name]} disabled={!editable} live={live} onSave={(v) => onChange({ ...attrs, [f.name]: v })} />
  ));
}

export function ChangeCustomFields({ c, editable }) {
  const { s, run } = useStore();
  const defs = changeFields(s, c.type);
  // answers to a field that was retired or moved stay readable
  const kept = Object.entries(c.custom || {}).filter(([k]) => !defs.some((f) => f.name === k));
  if (!defs.length && !kept.length) return null;
  return (
    <div className="specs cf-change">
      {defs.map((f) => (
        <FieldInput key={f.id} f={f} value={c.custom?.[f.name]} disabled={!editable} onSave={(v) => run("updateChange", { changeId: c.id, patch: { custom: { [f.name]: v } } })} />
      ))}
      {kept.map(([k, v]) => <Field key={k} label={k + " (retired)"}><span className="ro">{v}</span></Field>)}
    </div>
  );
}
