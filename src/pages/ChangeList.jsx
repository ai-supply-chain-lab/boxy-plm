import { useState } from 'react';
import { useStore } from '../lib/store.jsx';
import { ChangeLink, Status, Select, Link, CopyCsv, PageIntro, Term } from '../components/ui.jsx';
import { shortDate } from '../lib/rules.js';

import { ageDays } from '../lib/calendar.js';
import { eligible } from '../lib/flow.js';
import { DataTable } from '../components/DataTable.jsx';

const roleShort = (role) =>
  role === 'Engineering' ? 'ENG' : role === 'Supply Chain' ? 'SC' : role === 'Quality' ? 'QA' : (role || '?').slice(0, 3).toUpperCase();

const columns = [
  { id: 'number', header: 'Number', meta: { sticky: true }, accessorFn: (c) => c.id, size: 120, cell: ({ row }) => <ChangeLink id={row.original.id} /> },
  { id: 'title', header: 'Title', accessorFn: (c) => c.title, size: 280 },
  { id: 'reason', header: 'Reason', accessorFn: (c) => c.reason, size: 110 },
  { id: 'priority', header: 'Priority', size: 105, accessorFn: (c) => ['High', 'Medium', 'Low'].indexOf(c.priority), sortingFn: 'basic', cell: ({ row }) => <span className={`prio p-${row.original.priority}`}>{row.original.priority}</span> },
  { id: 'status', header: 'Status', accessorFn: (c) => c.status, size: 125, cell: ({ row }) => <Status value={row.original.status} /> },
  {
    id: 'approvals',
    header: 'Approvals',
    enableSorting: false,
    size: 210,
    accessorFn: (c) => c.approvals.length,
    cell: ({ row }) => {
      const c = row.original;
      if (!c.approvals.length) return <span className="muted">Not routed yet</span>;
      const done = c.approvals.filter((a) => a.decision === 'Approved').length;
      return (
        <span className="approval-chips" aria-label={`${done} of ${c.approvals.length} approved`}>
          {c.approvals.map((a) => {
            const cls = a.decision === 'Approved' ? 'ok' : a.decision === 'Rejected' ? 'bad' : 'wait';
            const mark = a.decision === 'Approved' ? '✓' : a.decision === 'Rejected' ? '✕' : '·';
            return (
              <span key={a.role} title={`${a.role}: ${a.decision || 'waiting'}`} className={`ap-chip ${cls}`}>
                {roleShort(a.role)} {mark}
              </span>
            );
          })}
        </span>
      );
    },
  },
  { id: 'age', header: 'Age (days)', size: 105, meta: { num: true }, accessorFn: (c) => ageDays(c.createdAt) },
  { id: 'owner', header: 'Owner', accessorFn: (c) => c.createdBy, size: 145 },
];

/** "3 changes are open. 1 is waiting for your approval." */
function changeFinding(open, mine, isViewer) {
  const lead = !open.length
    ? "No changes are open."
    : `${open.length} ${open.length === 1 ? "change is" : "changes are"} open.`;
  if (isViewer || !open.length) return lead;
  if (!mine.length) return `${lead} None is waiting for you.`;
  return `${lead} ${mine.length === open.length && mine.length > 1 ? "All" : mine.length} ${mine.length === 1 ? "is" : "are"} waiting for your approval.`;
}

export default function ChangeList() {
  const { s, user } = useStore();
  const [type, setType] = useState('All');
  const [status, setStatus] = useState('Open');
  const [quick, setQuick] = useState('open');

  const typed = s.changes.filter((c) => type === 'All' || c.type === type);
  const openList = typed.filter((c) => !['Released', 'Closed', 'Cancelled'].includes(c.status));
  const awaitingMe = openList.filter((c) =>
    c.approvals.some((a) => eligible(c, a, user, true)),
  );
  const inReviewCount = openList.filter((c) => c.status === 'In Review').length;
  const highCount = openList.filter((c) => c.priority === 'High').length;
  const draftsCount = openList.filter((c) => c.status === 'Draft').length;
  const releasedCount = typed.filter((c) => c.status === 'Released').length;
  const allOpen = s.changes.filter((c) => !['Released', 'Closed', 'Cancelled'].includes(c.status));
  const allMine = allOpen.filter((c) => c.approvals.some((a) => eligible(c, a, user, true)));

  const rows = typed.filter((c) => {
    if (quick === 'mine') return awaitingMe.includes(c);
    if (status === 'All') return true;
    return status === 'Open' ? !['Released', 'Closed', 'Cancelled'].includes(c.status) : c.status === status;
  });
  const csv = [['Number', 'Type', 'Title', 'Reason', 'Priority', 'Status', 'Created', 'Created by', 'Affected items'], ...rows.map((c) => [c.id, c.type, c.title, c.reason, c.priority, c.status, shortDate(c.createdAt), c.createdBy, c.affected.map((a) => a.itemId).join(' ')])];

  return (
    <>
      <div className="page-head finding-head">
        <div>
          <h1>
            <span className="eyebrow">Changes</span>
            <span className="sr">: </span>
            <span className="finding">{changeFinding(allOpen, allMine, user.role === 'Viewer')}</span>
          </h1>
          <p className="muted asof">
            {inReviewCount} in review, {highCount} high priority, {draftsCount} {draftsCount === 1 ? 'draft' : 'drafts'}. Requests are{' '}
            <Term k="ECR">ECR</Term>, orders are <Term k="ECO">ECO</Term>.
          </p>
        </div>
        <div className="actions">
          <CopyCsv rows={csv} />
          {user.role !== 'Viewer' && <><Link to="new-ecr" className="btn ghost btnlike">New ECR</Link><Link to="new-eco" className="btn">New ECO</Link></>}
        </div>
      </div>
      <PageIntro id="changes" purpose={'Every change to the product goes through here. A change request (ECR) asks for a change; a change order (ECO) makes it.'} can={['Open a change to see what it does and what its next step is.', 'Filter by queue, type, or status.', 'Start a new request (ECR) when you spot a problem, or a change order (ECO) to fix it directly.']}>
        <p>An <b>ECR</b> (engineering change request) says "something should change, and here is why". It holds no design edits. An <b>ECO</b> (engineering change order) holds the actual new revisions and BOM edits, and goes through approval. One ECR usually leads to one ECO.</p>
        <p>The chips under <b>Approvals</b> show each required department sign-off (ENG, SC, QA). Green is approved, red is rejected, amber is waiting. <b>Age</b> counts days since the change was raised.</p>
      </PageIntro>
      <div className="filters">
        <div className="qtabs" role="group" aria-label="Change queue filters">
          {[
            ['open', 'All open', openList.length],
            ['mine', 'Awaiting me', awaitingMe.length],
            ['review', 'In review', inReviewCount],
            ['draft', 'Drafts', draftsCount],
            ['released', 'Released', releasedCount],
          ].map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={quick === id}
              onClick={() => {
                setQuick(id);
                const mapped = { open: 'Open', mine: 'In Review', review: 'In Review', draft: 'Draft', released: 'Released' };
                setStatus(mapped[id] || 'Open');
              }}
            >
              {label}
              <span className="qcount">{count}</span>
            </button>
          ))}
        </div>
        <Select label="Type" value={type} onChange={setType} options={[{ value: 'All', label: 'Requests and orders' }, { value: 'ECR', label: 'Requests (ECR) only' }, { value: 'ECO', label: 'Orders (ECO) only' }]} />
        <Select label="Status" value={status} onChange={(v) => { setStatus(v); setQuick('custom'); }} options={[{ value: 'Open', label: 'Open (not finished)' }, { value: 'All', label: 'Any status' }, 'Draft', 'Submitted', 'In Work', 'In Review', 'Approved', 'Rejected', 'Released', 'Closed', 'Cancelled']} />
      </div>
      <DataTable
        viewKey="changes"
        label="Changes"
        data={rows}
        getRowId={(c) => c.id}
        columns={columns}
        rowProps={(c) => ({
          className: c.status === 'Rejected' ? 'row-critical' : '',
        })}
        empty="No changes match those filters."
      />
    </>
  );
}
