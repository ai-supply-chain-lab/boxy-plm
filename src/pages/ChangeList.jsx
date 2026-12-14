import { useState } from 'react';
import { useStore } from '../lib/store.jsx';
import { ChangeLink, Status, Select, Link, CopyCsv , PageIntro, Term } from '../components/ui.jsx';
import { shortDate } from '../lib/rules.js';

import { ageDays } from '../lib/calendar.js';
import { DataTable } from '../components/DataTable.jsx';

const columns = [
  { id: 'number', header: 'Number', accessorFn: (c) => c.id, size: 120, cell: ({ row }) => <ChangeLink id={row.original.id} /> },
  { id: 'title', header: 'Title', accessorFn: (c) => c.title, size: 260 },
  { id: 'reason', header: 'Reason', accessorFn: (c) => c.reason, size: 110 },
  { id: 'priority', header: 'Priority', size: 100, accessorFn: (c) => ['High', 'Medium', 'Low'].indexOf(c.priority), sortingFn: 'basic', cell: ({ row }) => <span className={`prio p-${row.original.priority}`}>{row.original.priority}</span> },
  { id: 'status', header: 'Status', accessorFn: (c) => c.status, size: 120, cell: ({ row }) => <Status value={row.original.status} /> },
  { id: 'approvals', header: 'Approvals', enableSorting: false, size: 110, accessorFn: (c) => c.approvals.length, cell: ({ row }) => { const c = row.original; return c.approvals.length ? <span className="pips" aria-label="Approvals">{c.approvals.map((a) => <i key={a.role} title={`${a.role}: ${a.decision || 'waiting'}`} className={a.decision === 'Approved' ? 'ok' : a.decision === 'Rejected' ? 'bad' : ''} />)}</span> : ''; } },
  { id: 'age', header: 'Age (days)', size: 110, meta: { num: true }, accessorFn: (c) => ageDays(c.createdAt) },
  { id: 'owner', header: 'Owner', accessorFn: (c) => c.createdBy, size: 140 },
];

export default function ChangeList() {
  const { s, user } = useStore();
  const [type, setType] = useState('All');
  const [status, setStatus] = useState('Open');
  const rows = s.changes
    .filter((c) => type === 'All' || c.type === type)
    .filter((c) => status === 'All' || (status === 'Open' ? !['Released', 'Closed', 'Cancelled'].includes(c.status) : c.status === status));
  const csv = [['Number', 'Type', 'Title', 'Reason', 'Priority', 'Status', 'Created', 'Created by', 'Affected items'], ...rows.map((c) => [c.id, c.type, c.title, c.reason, c.priority, c.status, shortDate(c.createdAt), c.createdBy, c.affected.map((a) => a.itemId).join(' ')])];
  return (
    <>
      <div className="page-head">
        <div><h1>Changes</h1><p className="muted">{rows.length} shown. <Term k="ECR">ECRs</Term> propose a change; <Term k="ECO">ECOs</Term> carry it out.</p></div>
        <div className="actions">
          <CopyCsv rows={csv} />
          {user.role !== 'Viewer' && <><Link to="new-ecr" className="btn ghost btnlike">New ECR</Link><Link to="new-eco" className="btn">New ECO</Link></>}
        </div>
      </div>
      <PageIntro id="changes" purpose={'Every change to the product goes through here. A change request (ECR) asks for a change; a change order (ECO) makes it.'} can={['Open a change to see what it does and what its next step is.', 'Filter by type or status. Open shows everything not yet finished.', 'Start a new request (ECR) when you spot a problem, or a change order (ECO) to fix it directly.']}>
        <p>An <b>ECR</b> (engineering change request) says "something should change, and here is why". It holds no design edits. An <b>ECO</b> (engineering change order) holds the actual new revisions and BOM edits, and goes through approval. One ECR usually leads to one ECO.</p>
        <p>The dots under <b>Approvals</b> are the assigned sign-offs in review order. Green is approved, red is rejected, grey is waiting. <b>Age</b> counts days since the change was raised; old open changes are a warning sign in any PLM review.</p>
      </PageIntro>
      <div className="filters">
        <Select label="Type" value={type} onChange={setType} options={[{ value: 'All', label: 'Requests and orders' }, { value: 'ECR', label: 'Requests (ECR) only' }, { value: 'ECO', label: 'Orders (ECO) only' }]} />
        <Select label="Status" value={status} onChange={setStatus} options={[{ value: 'Open', label: 'Open (not finished)' }, { value: 'All', label: 'Any status' }, 'Draft', 'Submitted', 'In Work', 'In Review', 'Approved', 'Rejected', 'Released', 'Closed', 'Cancelled']} />
      </div>
      <DataTable
        viewKey="changes"
        label="Changes"
        data={rows}
        getRowId={(c) => c.id}
        columns={columns}
      />
    </>
  );
}
