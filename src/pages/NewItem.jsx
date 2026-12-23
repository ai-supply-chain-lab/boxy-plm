import { useState } from 'react';
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useStore } from '../lib/store.jsx';
import { Field, Select, go , PageIntro, Term } from '../components/ui.jsx';
import { CATEGORIES, categoryOf, nextNumber, canEdit } from '../lib/rules.js';
import { UnsavedGuard } from '../components/UnsavedGuard.jsx';
import { similarItems } from '../lib/followup.js';
import { ItemCustomFields } from '../components/CustomFields.jsx';

export default function NewItem() {
  const { s, user, run } = useStore();
  const [category, setCategory] = useState('Passive');
  const [description, setDescription] = useState('');
  const [cost, setCost] = useState('');
  const [uom, setUom] = useState('ea');
  const [lead, setLead] = useState('');
  const [attrs, setAttrs] = useState({});
  const fields = categoryOf(category).fields;
  const [allow, setAllow] = useState(false);
  const twins = similarItems(s, description, category);
  const blocked = twins.some((t) => t.score >= 0.85);

  const [saved, setSaved] = useState(false);
  const dirty = !saved && (description !== '' || cost !== '' || lead !== '' || Object.values(attrs).some(Boolean));
  const submit = (e) => {
    e.preventDefault();
    setSaved(true);
    const clean = { ...attrs, ...Object.fromEntries(fields.map((f) => [f, attrs[f] || ''])) };
    const num = run('createItem', { category, description, cost, uom, leadTimeWeeks: lead, attrs: clean, allowDuplicate: allow });
    if (num) { go(`item-${num}`); } else setSaved(false);
  };

  return (
    <>
      <div className="page-head"><div><h1>New item</h1><p className="muted">The next number for {category} is <b>{nextNumber(s.items, category)}</b>.</p></div></div>
      <PageIntro id="new-item" purpose={'Create a new part. It starts as a working draft at Rev A that you can edit freely.'} can={['Pick a category: it sets the number and the fields to fill.', 'Fill what you know. Everything can be edited until the part is released through an ECO.']}>
        <p>A new item starts at <b>Rev A</b> as a <b>working</b> draft in the <b>In Design</b> state. You can edit it freely. To make it official, add it to an ECO; when the ECO is released, Rev A becomes the released revision and from then on changes need another ECO.</p>
      </PageIntro>
      {!canEdit(user) && <div className="note">Your current role is {user.role}. Switch to an Engineer or Admin in the top bar to create items.</div>}
      <form className="card form" onSubmit={submit}>
        <Field label="Category" hint="Sets the number prefix and the attribute fields."><Select value={category} onChange={(v) => { setCategory(v); setAttrs({}); }} options={CATEGORIES.map((c) => c.name)} /></Field>
        <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. MLCC 10 uF 6.3 V X5R 0402" required /></Field>
        {twins.length > 0 && (
          <div className={'note ' + (blocked ? 'bad' : 'quiet')}>
            <b>{blocked ? 'This part may already exist.' : 'Similar parts already exist.'}</b> Reusing a part keeps demand and stock in one place.
            <ul>{twins.map((t) => <li key={t.id}><a href={'#item-' + t.id}>{t.id}</a> · {t.description} · {Math.round(t.score * 100)}% alike</li>)}</ul>
            {blocked && <label><input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} style={{ width: 16, minHeight: 14 }} /> Create anyway. It is a different part.</label>}
          </div>
        )}
        <div className="three">
          <Field label="Unit cost (USD)"><Input type="number" step="any" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
          <Field label="Unit of measure"><Input value={uom} onChange={(e) => setUom(e.target.value)} /></Field>
          <Field label="Lead time (weeks)"><Input type="number" value={lead} onChange={(e) => setLead(e.target.value)} /></Field>
        </div>
        <div className="three">
          {fields.map((f) => <Field key={f} label={f}><Input value={attrs[f] || ''} onChange={(e) => setAttrs({ ...attrs, [f]: e.target.value })} /></Field>)}
          <ItemCustomFields category={category} attrs={attrs} editable live onChange={setAttrs} />
        </div>
        <div className="actions"><Button type="submit" disabled={!canEdit(user)}>Create item at Rev A</Button><Button variant="outline" type="button" className="ghost" onClick={() => go('items')}>Cancel</Button></div>
      </form>
      <UnsavedGuard dirty={dirty} what="this new part" />
    </>
  );
}
