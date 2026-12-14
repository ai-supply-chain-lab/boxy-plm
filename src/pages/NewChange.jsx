import { useState } from 'react';
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useStore } from '../lib/store.jsx';
import { Field, Select, PartPicker, go, ItemLink , PageIntro, Term } from '../components/ui.jsx';
import { UnsavedGuard } from '../components/UnsavedGuard.jsx';
import { REASONS, PRIORITIES, DISPOSITIONS, currentRev } from '../lib/rules.js';

export default function NewChange({ type }) {
  const { s, user, run } = useStore();
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('Supply');
  const [priority, setPriority] = useState('Medium');
  const [description, setDescription] = useState('');
  const [disposition, setDisposition] = useState(DISPOSITIONS[0]);
  const [effectiveDate, setEffectiveDate] = useState('');
  const [affected, setAffected] = useState(() => {
    const v = sessionStorage.getItem('plm-new-affected');
    sessionStorage.removeItem('plm-new-affected');
    return v ? [v] : [];
  });

  const [saved, setSaved] = useState(false);
  const dirty = !saved && (title !== '' || description !== '' || affected.length > 0);
  const submit = (e) => {
    e.preventDefault();
    setSaved(true);
    const id = run('createChange', { type, title, reason, priority, description, disposition: type === 'ECO' ? disposition : '', effectiveDate, affectedItemIds: affected }, `Created ${type}.`);
    if (id) go(`change-${id}`);
    else setSaved(false);
  };

  return (
    <>
      <div className="page-head"><div><h1>New {type === 'ECO' ? 'change order (ECO)' : 'change request (ECR)'}</h1></div></div>
      <PageIntro id="new-change" purpose={'Write down what should change and which parts are involved. It is saved as a Draft that you can keep editing.'} can={['Give it a short title someone can understand in a list.', 'Pick the reason and priority.', 'Add the affected parts. For an ECO, each one gets a pending revision to edit.']}>
        <p>{type === 'ECR'
          ? 'Use an ECR when you spot a problem or an opportunity but the fix is not yet designed. Once submitted, an engineer turns it into an ECO.'
          : 'Use an ECO to make the change itself. Adding an affected item creates its next revision (for example C to D) as a pending copy. You edit that copy, submit for approval, and nothing reaches production until the ECO is released.'}</p>
      </PageIntro>
      {user.role === 'Viewer' && <div className="note">Viewers cannot raise changes. Switch user in the top bar.</div>}
      <form className="card form" onSubmit={submit}>
        <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={type === 'ECO' ? 'e.g. Replace EOL oscillator on h150a' : 'e.g. Oscillator 360-00801 going end of life'} required /></Field>
        <div className="three">
          <Field label="Reason"><Select value={reason} onChange={setReason} options={REASONS} /></Field>
          <Field label="Priority"><Select value={priority} onChange={setPriority} options={PRIORITIES} /></Field>
          <Field label="Effective date (optional)"><Input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} /></Field>
        </div>
        <Field label={type === 'ECO' ? 'What changes and why' : 'Problem and why it matters'}><textarea rows="4" value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {type === 'ECO' && <Field label="Disposition of existing stock" hint="What happens to parts already on the shelf or in production."><Select value={disposition} onChange={setDisposition} options={DISPOSITIONS} /></Field>}
        <Field label="Affected items" hint={type === 'ECO' ? 'Each one gets a new pending revision you can edit.' : 'The items you think are involved.'}>
          <PartPicker exclude={affected} onPick={(id) => setAffected([...affected, id])} />
        </Field>
        {affected.length > 0 && (
          <ul className="chips">
            {affected.map((id) => <li key={id}><ItemLink id={id} /> {currentRev(s, id)?.description} <Button variant="outline" size="sm" type="button" className="ghost small" onClick={() => setAffected(affected.filter((x) => x !== id))} aria-label={`Remove ${id}`}>Remove</Button></li>)}
          </ul>
        )}
        <div className="actions"><Button type="submit">Create {type} as Draft</Button><Button variant="outline" type="button" className="ghost" onClick={() => go('changes')}>Cancel</Button></div>
      </form>
      <UnsavedGuard dirty={dirty} what={`this ${type === 'ECO' ? 'change order' : 'change request'}`} />
    </>
  );
}
