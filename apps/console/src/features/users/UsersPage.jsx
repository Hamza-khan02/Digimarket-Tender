import { useState } from 'react';
import { Copy, KeyRound, Lock, ShieldCheck, ShieldOff, Unlock, UserPlus, Users } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi, useDebounce, useQueryState } from '../../shared/hooks/index.js';
import { formatRelative } from '../../shared/lib/format.js';
import {
  Avatar, Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, InlineAlert, Input, Menu, Modal, PageHeader, Pagination, Select,
} from '../../shared/ui/index.js';

const ROLE_HELP = { Admin: 'Everything, including users, sources and settings (2FA required)', Reviewer: 'Ingest, run, edit, approve and reject', Viewer: 'Read-only, can export' };

function TempPassword({ value, onClose, title }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal open={Boolean(value)} onClose={onClose} title={title} size="sm" footer={<Button onClick={onClose}>Done</Button>}>
      <InlineAlert tone="warn" title="Shown only once">Give it to the user through a secure channel. They must choose their own password at first sign-in.</InlineAlert>
      <div className="mt-4 flex items-center gap-2 rounded-lg border border-border bg-surface-2 p-3">
        <code className="flex-1 font-mono text-sm text-fg select-all">{value}</code>
        <Button size="sm" variant="secondary" icon={Copy} onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
    </Modal>
  );
}

export function UsersPage() {
  usePage({ title: 'Identity & Access' });
  const toast = useToast();
  const { user: me } = useAuth();
  const [filters, update] = useQueryState({ page: '1', pageSize: '25', sort: 'name', order: 'asc' });
  const [q, setQ] = useState(filters.q ?? '');
  const debounced = useDebounce(q, 300);
  const users = useApi(() => api.users.list({ ...filters, q: debounced }), [JSON.stringify(filters), debounced]);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ email: '', fullName: '', role: 'Reviewer' });
  const [temp, setTemp] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const create = async () => {
    try {
      const result = await api.users.create(form);
      setCreating(false);
      setForm({ email: '', fullName: '', role: 'Reviewer' });
      setTemp({ title: `Account created for ${result.user.fullName}`, value: result.temporaryPassword });
      users.reload();
    } catch (err) { toast.error('Could not create the user', err); }
  };
  const act = async (fn, success) => {
    try { const r = await fn(); if (success) toast.success(success); users.reload(); return r; } catch (err) { toast.error('Action failed', err); throw err; }
  };

  return (
    <div className="mx-auto max-w-[100rem] space-y-5">
      <PageHeader title="Identity & Access" description="Accounts and roles. Role changes and deactivation end the user's sessions immediately; every change is audited."
        actions={<Button icon={UserPlus} onClick={() => setCreating(true)}>Add user</Button>} />
      <div className="flex flex-wrap gap-2">
        <div className="min-w-0 flex-1 basis-60"><Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or e-mail" aria-label="Search users" /></div>
        <Select className="w-40" aria-label="Role" value={filters.role ?? ''} onChange={(e) => update({ role: e.target.value })}>
          <option value="">All roles</option><option>Admin</option><option>Reviewer</option><option>Viewer</option>
        </Select>
        <Select className="w-40" aria-label="State" value={filters.active ?? ''} onChange={(e) => update({ active: e.target.value })}>
          <option value="">Any state</option><option value="true">Active</option><option value="false">Deactivated</option>
        </Select>
      </div>
      <Card className="overflow-hidden">
        <DataTable rows={users.data?.data} loading={users.loading} error={users.error} onRetry={users.reload}
          sort={filters.sort} order={filters.order} onSort={(sort, order) => update({ sort, order }, { resetPage: false })}
          empty={<EmptyState icon={Users} title="No users found" />}
          columns={[
            { key: 'name', header: 'User', sortKey: 'name', render: (u) => (
              <div className="flex items-center gap-3"><Avatar name={u.fullName} /><div className="min-w-0"><p className="truncate font-medium text-fg">{u.fullName}{u.id === me?.id && <span className="text-fg-3"> (you)</span>}</p><p className="truncate text-xs text-fg-3">{u.email}</p></div></div>
            ) },
            { key: 'role', header: 'Role', sortKey: 'role', render: (u) => (
              <Select className="h-8 w-32 text-xs" aria-label={`Role of ${u.fullName}`} value={u.role} disabled={u.id === me?.id}
                onChange={(e) => act(() => api.users.update(u.id, { role: e.target.value }), `${u.fullName} is now ${e.target.value}`)} title={ROLE_HELP[u.role]}>
                <option>Admin</option><option>Reviewer</option><option>Viewer</option>
              </Select>
            ) },
            { key: 'security', header: 'Security', priority: 2, render: (u) => (
              <span className="flex flex-wrap gap-1">
                {u.mfaEnabled ? <Badge tone="ok" icon={ShieldCheck}>2FA</Badge> : <Badge icon={ShieldOff}>No 2FA</Badge>}
                {u.lockedUntil && <Badge tone="bad" icon={Lock}>Locked</Badge>}
                {u.mustChangePassword && <Badge tone="warn">Temp. password</Badge>}
              </span>
            ) },
            { key: 'lastLogin', header: 'Last sign-in', sortKey: 'lastLogin', priority: 3, render: (u) => (u.lastLoginAt ? formatRelative(u.lastLoginAt) : 'never') },
            { key: 'state', header: 'State', render: (u) => <Badge tone={u.isActive ? 'ok' : 'neutral'}>{u.isActive ? 'Active' : 'Deactivated'}</Badge> },
            { key: 'actions', header: <span className="sr-only">Actions</span>, render: (u) => (
              <Menu items={[
                { label: 'Reset password', icon: KeyRound, onClick: () => setConfirm({ kind: 'reset', user: u }) },
                u.lockedUntil && { label: 'Unlock sign-in', icon: Unlock, onClick: () => act(() => api.users.unlock(u.id), 'Unlocked') },
                u.mfaEnabled && { label: 'Reset 2FA', icon: ShieldOff, onClick: () => setConfirm({ kind: 'mfa', user: u }) },
                u.id !== me?.id && 'divider',
                u.id !== me?.id && { label: u.isActive ? 'Deactivate' : 'Reactivate', danger: u.isActive, onClick: () => setConfirm({ kind: 'active', user: u }) },
              ]} trigger={({ toggle }) => <button type="button" onClick={toggle} className="rounded-md px-2 py-1 text-fg-3 hover:bg-surface-3 hover:text-fg" aria-label={`Actions for ${u.fullName}`}>•••</button>} />
            ) },
          ]}
          cardTitle={(u) => u.fullName} cardBadge={(u) => <Badge>{u.role}</Badge>} cardMeta={(u) => [<span key="e">{u.email}</span>, <span key="s">{u.isActive ? 'active' : 'deactivated'}</span>]}
          footer={<Pagination meta={users.data?.meta} onPage={(page) => update({ page }, { resetPage: false })} />} />
      </Card>

      <Modal open={creating} onClose={() => setCreating(false)} title="Add user" description="A temporary password is generated; the user chooses their own at first sign-in."
        footer={<><Button variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button onClick={create} disabled={!form.email || form.fullName.trim().length < 2}>Create account</Button></>}>
        <div className="space-y-4">
          <Field label="Full name">{(id) => <Input id={id} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />}</Field>
          <Field label="E-mail">{(id) => <Input id={id} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
          <Field label="Role" hint={ROLE_HELP[form.role]}>{(id) => (
            <Select id={id} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option>Admin</option><option>Reviewer</option><option>Viewer</option></Select>
          )}</Field>
        </div>
      </Modal>
      <TempPassword value={temp?.value} title={temp?.title} onClose={() => setTemp(null)} />
      <ConfirmDialog open={confirm?.kind === 'reset'} onClose={() => setConfirm(null)} title={`Reset ${confirm?.user.fullName}'s password?`} confirmLabel="Reset"
        description="All their sessions end. You will see a temporary password once."
        onConfirm={async () => { const r = await act(() => api.users.resetPassword(confirm.user.id)); setTemp({ title: `New temporary password for ${confirm.user.fullName}`, value: r.temporaryPassword }); }} />
      <ConfirmDialog open={confirm?.kind === 'mfa'} onClose={() => setConfirm(null)} title="Reset two-factor authentication?" confirmLabel="Reset 2FA" tone="danger"
        description="Use this when the user lost their phone. They must enrol again at next sign-in (mandatory for admins)."
        onConfirm={() => act(() => api.users.resetMfa(confirm.user.id), '2FA reset')} />
      <ConfirmDialog open={confirm?.kind === 'active'} onClose={() => setConfirm(null)} title={`${confirm?.user.isActive ? 'Deactivate' : 'Reactivate'} ${confirm?.user.fullName}?`}
        confirmLabel={confirm?.user.isActive ? 'Deactivate' : 'Reactivate'} tone={confirm?.user.isActive ? 'danger' : 'primary'}
        description={confirm?.user.isActive ? 'They are signed out everywhere and cannot sign in. Their history is kept.' : 'They can sign in again.'}
        onConfirm={() => act(() => api.users.update(confirm.user.id, { isActive: !confirm.user.isActive }), 'Updated')} />
    </div>
  );
}
