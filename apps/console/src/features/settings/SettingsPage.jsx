import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity, BellRing, BookA, Cpu, Database, HardDrive, KeyRound, Laptop, Monitor, Moon, Palette, Plus, ScrollText, ShieldCheck, Sparkles, Sun, Trash2, UserRound,
} from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { usePage } from '../../app/providers/PageMetaProvider.jsx';
import { useTheme } from '../../app/providers/ThemeProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { useApi } from '../../shared/hooks/index.js';
import { formatDateTime, formatRelative, humanize } from '../../shared/lib/format.js';
import {
  Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, IconButton, InlineAlert, Input, KeyValueGrid, Modal,
  PageHeader, Pagination, SegmentedControl, Select, Skeleton, Switch, Tabs,
} from '../../shared/ui/index.js';
import { ChangePasswordForm, MfaEnrolment, RecoveryCodes } from '../auth/SetupPages.jsx';
import { ThemeSwatches } from '../../layouts/ThemePicker.jsx';

function SecurityTab() {
  const { user, refresh, isAdmin } = useAuth();
  const toast = useToast();
  const sessions = useApi(() => api.auth.sessions(), []);
  const [enrolling, setEnrolling] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [codes, setCodes] = useState(null);
  const [form, setForm] = useState({ password: '', code: '' });
  const [regenCode, setRegenCode] = useState('');
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader icon={UserRound} title="Profile" />
        <CardBody><KeyValueGrid items={[{ label: 'Name', value: user.fullName }, { label: 'E-mail', value: user.email }, { label: 'Role', value: user.role },
          { label: 'Last sign-in', value: formatDateTime(user.lastLoginAt) }]} /></CardBody>
      </Card>
      <Card>
        <CardHeader icon={ShieldCheck} title="Two-factor authentication" subtitle={isAdmin ? 'Mandatory for administrators' : 'Recommended'} />
        <CardBody className="space-y-3">
          {user.mfaEnabled ? (
            <>
              <InlineAlert tone="ok" icon={ShieldCheck}>Enabled - sign-in requires a code from your authenticator app.</InlineAlert>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Code to regenerate recovery codes" className="flex-1">{(id) => <Input id={id} inputMode="numeric" maxLength={6} value={regenCode} onChange={(e) => setRegenCode(e.target.value.replace(/\D/g, ''))} />}</Field>
                <Button variant="secondary" disabled={regenCode.length !== 6} onClick={async () => { try { setCodes((await api.auth.recoveryCodes(regenCode)).recoveryCodes); setRegenCode(''); } catch (e) { toast.error('Not accepted', e); } }}>New recovery codes</Button>
              </div>
              {!isAdmin && <Button variant="ghost" className="text-bad" onClick={() => setDisabling(true)}>Disable 2FA…</Button>}
            </>
          ) : <><p className="text-sm text-fg-2">Protect your account with an authenticator app.</p><Button icon={ShieldCheck} onClick={() => setEnrolling(true)}>Set up 2FA</Button></>}
        </CardBody>
      </Card>
      <Card>
        <CardHeader icon={KeyRound} title="Change password" />
        <CardBody><ChangePasswordForm onDone={async () => { toast.success('Password changed', 'Other sessions were signed out.'); await refresh(); sessions.reload(); }} /></CardBody>
      </Card>
      <Card>
        <CardHeader icon={Laptop} title="Active sessions" subtitle="Each browser where you are signed in" />
        <ul className="divide-y divide-border">
          {!sessions.data ? <li className="p-4"><Skeleton className="h-10" /></li> : sessions.data.data.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <Monitor className="size-5 shrink-0 text-fg-3" aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <p className="truncate text-fg">{s.userAgent?.replace(/\(.*?\)/g, '').slice(0, 60) ?? 'Unknown device'} {s.current && <Badge tone="ok">this device</Badge>}</p>
                <p className="text-xs text-fg-3">{s.ip} · active {formatRelative(s.lastUsedAt)} · since {formatDateTime(s.startedAt)}</p>
              </div>
              {!s.current && <Button size="xs" variant="secondary" onClick={async () => { await api.auth.revokeSession(s.id); toast.success('Session revoked'); sessions.reload(); }}>Revoke</Button>}
            </li>
          ))}
        </ul>
      </Card>
      <Modal open={enrolling} onClose={() => setEnrolling(false)} title="Set up two-factor authentication">
        <MfaEnrolment onDone={async () => { setEnrolling(false); await refresh(); }} />
      </Modal>
      <Modal open={Boolean(codes)} onClose={() => setCodes(null)} title="New recovery codes" footer={<Button onClick={() => setCodes(null)}>I saved them</Button>}>
        {codes && <RecoveryCodes codes={codes} />}
      </Modal>
      <Modal open={disabling} onClose={() => setDisabling(false)} title="Disable two-factor authentication" size="sm"
        footer={<><Button variant="secondary" onClick={() => setDisabling(false)}>Cancel</Button><Button variant="danger" onClick={async () => {
          try { await api.auth.mfaDisable(form); toast.success('2FA disabled'); setDisabling(false); await refresh(); } catch (e) { toast.error('Not accepted', e); }
        }}>Disable</Button></>}>
        <div className="space-y-3">
          <Field label="Password">{(id) => <Input id={id} type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
          <Field label="Authentication code">{(id) => <Input id={id} inputMode="numeric" maxLength={6} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />}</Field>
        </div>
      </Modal>
    </div>
  );
}

function AppearanceTab() {
  const theme = useTheme();
  return (
    <Card className="max-w-3xl">
      <CardHeader icon={Palette} title="Appearance" subtitle="Saved to your account and applied on every device" />
      <CardBody className="space-y-6">
        <div><p className="mb-2 text-sm font-medium text-fg">Mode</p>
          <SegmentedControl size="md" label="Mode" value={theme.mode} onChange={(mode) => theme.update({ mode })} options={[
            { value: 'light', label: <span className="inline-flex items-center gap-1.5"><Sun className="size-4" />Light</span> },
            { value: 'dark', label: <span className="inline-flex items-center gap-1.5"><Moon className="size-4" />Dark</span> },
            { value: 'system', label: <span className="inline-flex items-center gap-1.5"><Monitor className="size-4" />System</span> }]} /></div>
        <div><p className="mb-2 text-sm font-medium text-fg">Colour theme</p><ThemeSwatches size="lg" value={theme.theme} onChange={(id) => theme.update({ theme: id })} /></div>
        <div className="flex flex-wrap gap-8">
          <div><p className="mb-2 text-sm font-medium text-fg">Density</p><SegmentedControl size="md" label="Density" value={theme.density} onChange={(density) => theme.update({ density })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /></div>
          <div><p className="mb-2 text-sm font-medium text-fg">Text size</p><SegmentedControl size="md" label="Text size" value={theme.textSize} onChange={(textSize) => theme.update({ textSize })} options={[{ value: 'S', label: 'Small' }, { value: 'M', label: 'Medium' }, { value: 'L', label: 'Large' }]} /></div>
        </div>
        <div className="rounded-xl border border-border p-4">
          <p className="mb-3 text-xs font-semibold tracking-wide text-fg-3 uppercase">Preview</p>
          <div className="flex flex-wrap items-center gap-2"><Button size="sm">Primary</Button><Button size="sm" variant="secondary">Secondary</Button><Badge tone="ok">Valid</Badge><Badge tone="warn">In review</Badge><Badge tone="bad">Rejected</Badge><Badge tone="accent">Accent</Badge></div>
        </div>
        <p className="text-xs text-fg-3">Chart colours stay the same in every theme: they are a validated, colour-blind-safe palette chosen separately for light and dark mode.</p>
      </CardBody>
    </Card>
  );
}

const ALERTS = [['run.finished', 'My extraction runs finish'], ['run.failed', 'A run fails (admins)'], ['review.new', 'New tenders need review'],
  ['tender.assigned', 'A tender is assigned to me'], ['comment.mention', 'Someone @mentions me'], ['watch.closing', 'A watched tender closes soon'], ['source.down', 'A portal is unreachable (admins)']];

function NotificationsTab() {
  const toast = useToast();
  const prefs = useApi(() => api.workspace.preferences(), []);
  const save = async (patch) => {
    try { prefs.setData(await api.workspace.savePreferences(patch)); toast.success('Saved'); } catch (e) { toast.error('Could not save', e); }
  };
  if (!prefs.data) return <Skeleton className="h-64 max-w-3xl" />;
  return (
    <Card className="max-w-3xl">
      <CardHeader icon={BellRing} title="Alerts" subtitle="Delivered live in the notification center and kept in your alert history" />
      <CardBody className="space-y-4">
        {ALERTS.map(([key, label]) => <Switch key={key} label={label} checked={prefs.data.alerts[key] !== false} onChange={(v) => save({ alerts: { [key]: v } })} />)}
        <Field label="Warn me this many days before a watched tender closes">{(id) => (
          <Select id={id} className="w-40" value={prefs.data.closingSoonDays} onChange={(e) => save({ closingSoonDays: Number(e.target.value) })}>
            {[1, 2, 3, 5, 7, 14].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}
          </Select>
        )}</Field>
      </CardBody>
    </Card>
  );
}

const ASSISTANT_STATE = { ready: ['ok', 'Running'], starting: ['info', 'Starting'], stopped: ['info', 'Stopped'], crashed: ['bad', 'Stopped unexpectedly'],
  not_installed: ['warn', 'Not installed'], disabled: ['neutral', 'Switched off'] };
const GATEWAY_STATE = { ready: ['ok', 'Running'], starting: ['info', 'Starting'], crashed: ['bad', 'Not running'], not_installed: ['warn', 'Not installed'],
  external: ['ok', 'External'], off: ['neutral', 'Not used (rules-only)'], no_key: ['warn', 'Waiting for a provider key'] };

/** AI assistant + LiteLLM Gateway status. Keys are never shown; the switch is the ai.enabled setting. */
function AiAssistantCard({ ai, onToggle }) {
  const s = ai.assistant;
  const [aTone, aLabel] = ASSISTANT_STATE[s?.state] ?? ['neutral', s?.state ?? 'unknown'];
  const [gTone, gLabel] = GATEWAY_STATE[s?.gateway?.state] ?? ['neutral', s?.gateway?.state ?? 'unknown'];
  const short = (m) => (m ?? '').replace(/^litellm_proxy\//, '');
  return (
    <Card>
      <CardHeader icon={Sparkles} title="DGMarket AI Assistant" subtitle="AI runs only in the assistant, through the LiteLLM Gateway. Data-ingestion runs stay rules-only." />
      <CardBody className="space-y-4">
        <InlineAlert tone={ai.enabled ? 'ok' : 'info'} title={ai.enabled ? 'AI is on' : 'AI is off'}>{ai.reason}</InlineAlert>
        <KeyValueGrid columns={3} items={[
          { label: 'Assistant', value: <Badge tone={aTone}>{aLabel}</Badge> },
          { label: 'Mode', value: s?.aiMode ? (s.aiMode === 'litellm' ? 'LiteLLM Gateway' : 'Rules-only') : '—' },
          { label: 'LiteLLM Gateway', value: <Badge tone={gTone}>{gLabel}</Badge> },
          { label: 'Gateway address', value: s?.gateway?.url, mono: true },
          { label: 'Provider keys in gateway/.env', value: s?.gateway?.providersConfigured == null ? 'external gateway' : (s.gateway.providersConfigured.join(', ') || 'none yet') },
          { label: 'Models', value: s?.model ? [short(s.model), ...(s.fallbackModels ?? []).map(short)].join(' → ') : '—', mono: true },
        ]} />
        {s?.error && <p className="text-xs text-bad">{s.error}</p>}
        <Switch label="Use AI in the assistant (ai.enabled)" checked={ai.setting} onChange={onToggle} disabled={ai.provider === 'none'}
          description={ai.provider === 'none'
            ? 'Set AI_PROVIDER=litellm in apps/api/.env first.'
            : 'When on, notice text is sent through the LiteLLM Gateway to its configured providers. Changing it restarts the assistant (a few seconds).'} />
      </CardBody>
    </Card>
  );
}

function SystemTab() {
  const toast = useToast();
  const health = useApi(() => api.system.health(), []);
  const settings = useApi(() => api.system.settings(), []);
  const h = health.data;
  const Tile = ({ icon: Icon, label, ok, children }) => (
    <Card className="p-4"><div className="flex items-center justify-between"><p className="flex items-center gap-2 text-sm font-semibold text-fg"><Icon className="size-4 text-fg-3" />{label}</p>
      <Badge tone={ok ? 'ok' : 'bad'}>{ok ? 'OK' : 'Problem'}</Badge></div><div className="mt-2 space-y-0.5 text-xs text-fg-3">{children}</div></Card>
  );
  const update = async (key, value) => {
    try { await api.system.setSetting(key, value); toast.success('Setting saved', key); settings.reload(); } catch (e) { toast.error('Not saved', e); settings.reload(); }
  };
  return (
    <div className="space-y-5">
      {health.error ? <ErrorState problem={health.error} onRetry={health.reload} /> : !h ? <Skeleton className="h-28" /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Tile icon={Database} label="SQL Server" ok={h.database.ok}><p>{h.database.database} · {h.database.latencyMs} ms</p><p className="truncate">{h.database.version ?? h.database.error}</p></Tile>
          <Tile icon={Cpu} label="Extraction runtime" ok={h.runtime.ok}><p>Python {h.runtime.python} · engine v{h.runtime.engine_version}</p><p>{h.runtime.extractors?.length ?? 0} extractors · OCR {h.ocr.available ? 'available' : 'not installed'}</p></Tile>
          <Tile icon={HardDrive} label="Storage" ok={h.storage.ok}><p className="truncate">{h.storage.root}</p></Tile>
          <Tile icon={Activity} label="Orchestrator" ok><p>{h.orchestrator.activeRuns?.length ?? 0} active run(s) · max {h.orchestrator.maxConcurrent}</p><p>{h.realtimeConnections} live connection(s) · up {Math.round(h.uptimeSeconds / 60)} min</p></Tile>
        </div>
      )}
      {h && <AiAssistantCard ai={h.ai} onToggle={async (v) => { await update('ai.enabled', v); setTimeout(health.reload, 1500); }} />}
      <Card>
        <CardHeader title="System settings" subtitle="Changes apply immediately and are audited" />
        <ul className="divide-y divide-border">
          {(settings.data?.data ?? []).filter((s) => s.key !== 'ai.enabled').map((s) => (
            <li key={s.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
              <div className="min-w-0"><p className="font-mono text-sm text-fg">{s.key}</p><p className="text-xs text-fg-3">{s.description}</p></div>
              {typeof s.value === 'boolean'
                ? <Switch label="" checked={s.value} onChange={(v) => update(s.key, v)} disabled={!s.editable} />
                : <Input type="number" className="h-8 w-28" defaultValue={s.value} disabled={!s.editable} onBlur={(e) => Number(e.target.value) !== s.value && update(s.key, Number(e.target.value))} aria-label={s.key} />}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function GlossaryTab() {
  const { canOperate } = useAuth();
  const toast = useToast();
  const [language, setLanguage] = useState('');
  const glossary = useApi(() => api.glossary.list({ language }), [language]);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const save = async () => {
    const body = { languageCode: editing.languageCode, sourceTerm: editing.sourceTerm, englishTerm: editing.englishTerm || null, doNotTranslate: editing.doNotTranslate, note: editing.note || null };
    try { await (editing.id ? api.glossary.update(editing.id, body) : api.glossary.create(body)); toast.success('Glossary saved'); setEditing(null); glossary.reload(); }
    catch (e) { toast.error('Not saved', e); }
  };
  return (
    <Card className="overflow-hidden">
      <CardHeader icon={BookA} title="Translation glossary" subtitle="Procurement terms highlighted in the review translation workspace"
        actions={<>
          <Select className="h-8 w-32 text-xs" aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)}><option value="">All languages</option>{['FR', 'DE', 'PL', 'ES', 'IT', 'CS', 'NL', 'PT'].map((l) => <option key={l}>{l}</option>)}</Select>
          {canOperate && <Button size="sm" icon={Plus} onClick={() => setEditing({ languageCode: language || 'FR', sourceTerm: '', englishTerm: '', doNotTranslate: false, note: '' })}>Add term</Button>}
        </>} />
      <DataTable rows={glossary.data?.data} loading={glossary.loading} error={glossary.error} onRetry={glossary.reload} onRowClick={canOperate ? (g) => setEditing(g) : undefined}
        empty={<EmptyState icon={BookA} title="No glossary terms" />}
        columns={[
          { key: 'lang', header: 'Lang', render: (g) => <Badge>{g.languageCode}</Badge> },
          { key: 'term', header: 'Source term', className: 'font-medium text-fg', render: (g) => g.sourceTerm },
          { key: 'en', header: 'English', render: (g) => (g.doNotTranslate ? <Badge tone="info">keep as is</Badge> : g.englishTerm) },
          { key: 'note', header: 'Note', priority: 2, render: (g) => g.note ?? '—' },
          canOperate && { key: 'x', header: <span className="sr-only">Delete</span>, render: (g) => <IconButton icon={Trash2} size="sm" label="Delete term" onClick={(e) => { e.stopPropagation(); setDeleting(g); }} /> },
        ].filter(Boolean)}
        cardTitle={(g) => `${g.sourceTerm} → ${g.doNotTranslate ? '(keep)' : g.englishTerm}`} cardBadge={(g) => <Badge>{g.languageCode}</Badge>} />
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing?.id ? 'Edit term' : 'Add term'} size="sm"
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={save} disabled={!editing?.sourceTerm?.trim()}>Save</Button></>}>
        {editing && <div className="space-y-3">
          <Field label="Language (ISO)">{(id) => <Input id={id} maxLength={3} value={editing.languageCode} onChange={(e) => setEditing({ ...editing, languageCode: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Source term">{(id) => <Input id={id} value={editing.sourceTerm} onChange={(e) => setEditing({ ...editing, sourceTerm: e.target.value })} />}</Field>
          <Switch label="Do not translate" description="Proper names, programme or bulletin names" checked={editing.doNotTranslate} onChange={(v) => setEditing({ ...editing, doNotTranslate: v })} />
          {!editing.doNotTranslate && <Field label="English term">{(id) => <Input id={id} value={editing.englishTerm ?? ''} onChange={(e) => setEditing({ ...editing, englishTerm: e.target.value })} />}</Field>}
          <Field label="Note">{(id) => <Input id={id} value={editing.note ?? ''} onChange={(e) => setEditing({ ...editing, note: e.target.value })} />}</Field>
        </div>}
      </Modal>
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} title={`Delete "${deleting?.sourceTerm}"?`} tone="danger" confirmLabel="Delete"
        onConfirm={async () => { await api.glossary.remove(deleting.id); glossary.reload(); }} />
    </Card>
  );
}

function AuditTab() {
  const [filters, setFilters] = useState({ page: 1, action: '', outcome: '' });
  const log = useApi(() => api.system.auditLog(filters), [JSON.stringify(filters)]);
  return (
    <Card className="overflow-hidden">
      <CardHeader icon={ScrollText} title="Audit log" subtitle="Security events and every change, with user, IP and request ID"
        actions={<>
          <Input className="h-8 w-44 text-xs" placeholder="Action prefix, e.g. auth." value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value, page: 1 })} aria-label="Action" />
          <Select className="h-8 w-32 text-xs" aria-label="Outcome" value={filters.outcome} onChange={(e) => setFilters({ ...filters, outcome: e.target.value, page: 1 })}>
            <option value="">Any outcome</option><option value="success">Success</option><option value="failure">Failure</option><option value="denied">Denied</option>
          </Select>
        </>} />
      <DataTable rows={log.data?.data} loading={log.loading} error={log.error} onRetry={log.reload}
        columns={[
          { key: 'when', header: 'When', className: 'whitespace-nowrap text-xs', render: (a) => formatDateTime(a.createdAt) },
          { key: 'who', header: 'User', render: (a) => a.user?.fullName ?? <span className="text-fg-3">anonymous</span> },
          { key: 'action', header: 'Action', className: 'font-mono text-xs', render: (a) => a.action },
          { key: 'entity', header: 'Entity', priority: 2, className: 'text-xs', render: (a) => (a.entityType ? `${a.entityType} ${a.entityId ?? ''}` : '—') },
          { key: 'outcome', header: 'Outcome', render: (a) => <Badge tone={a.outcome === 'success' ? 'ok' : a.outcome === 'denied' ? 'warn' : 'bad'}>{humanize(a.outcome)}</Badge> },
          { key: 'ip', header: 'IP', priority: 3, className: 'font-mono text-xs', render: (a) => a.ip },
          { key: 'details', header: 'Details', priority: 4, className: 'max-w-xs', render: (a) => <span className="line-clamp-1 font-mono text-[0.7rem] text-fg-3">{a.details ? JSON.stringify(a.details) : ''}</span> },
        ]}
        cardTitle={(a) => a.action} cardMeta={(a) => [<span key="u">{a.user?.fullName ?? 'anonymous'}</span>, <span key="t">{formatDateTime(a.createdAt)}</span>]}
        footer={<Pagination meta={log.data?.meta} onPage={(page) => setFilters({ ...filters, page })} />} />
    </Card>
  );
}

export function SettingsPage() {
  usePage({ title: 'System Settings' });
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'security';
  useEffect(() => { if (!isAdmin && ['system', 'audit'].includes(tab)) setParams({ tab: 'security' }, { replace: true }); }, [isAdmin, tab, setParams]);
  return (
    <div className="mx-auto max-w-[100rem] space-y-5">
      <PageHeader title="System Settings" description="Your profile, security and appearance - and, for administrators, the platform itself." />
      <Tabs value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} tabs={[
        { value: 'security', label: 'Profile & security', icon: ShieldCheck },
        { value: 'appearance', label: 'Appearance', icon: Palette },
        { value: 'notifications', label: 'Notifications', icon: BellRing },
        { value: 'glossary', label: 'Glossary', icon: BookA },
        isAdmin && { value: 'system', label: 'System', icon: Cpu },
        isAdmin && { value: 'audit', label: 'Audit log', icon: ScrollText },
      ]} />
      {tab === 'security' && <SecurityTab />}
      {tab === 'appearance' && <AppearanceTab />}
      {tab === 'notifications' && <NotificationsTab />}
      {tab === 'glossary' && <GlossaryTab />}
      {tab === 'system' && isAdmin && <SystemTab />}
      {tab === 'audit' && isAdmin && <AuditTab />}
    </div>
  );
}
