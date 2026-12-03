import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ThemeProvider, useTheme } from '../app/providers/ThemeProvider.jsx';
import { visibleNav } from '../layouts/navigation.js';
import { formValues, toEngineDate, toFields, toInputDate } from '../features/tenders/tabs/review-form.js';
import { Dropzone } from '../features/ingestion/Dropzone.jsx';
import { formatMoney, formatPortalDate, tenderCode } from '../shared/lib/format.js';
import { DataTable } from '../shared/ui/data-table.jsx';
import { ReconciliationBar, StatusBadge } from '../shared/ui/display.jsx';

vi.mock('../shared/api/api.js', () => ({ api: { workspace: { savePreferences: vi.fn(async () => ({})) } } }));

describe('formatting', () => {
  it('shows portal times exactly as published (UTC wall clock)', () => {
    expect(formatPortalDate('2026-03-15T15:00:00.000Z')).toContain('15:00');
    expect(formatPortalDate(null)).toBe('—');
  });
  it('treats a 0.0 amount as "not stated"', () => {
    expect(formatMoney(0, 'INR')).toBe('—');
    expect(formatMoney(5000000, 'INR')).toContain('50,00,000');
  });
  it('builds tender codes', () => expect(tenderCode(42)).toBe('TND-000042'));
});

describe('review form conversions', () => {
  const record = {
    local_title: 'Supply of brake blocks', notice_title: 'Supply Of Brake Blocks', publish_date: '2026/11/20 10:00:00', notice_deadline: null,
    est_amount: 0.0, currency: 'INR', cpvs: [{ cpv_code: '34940000' }], customer_details: [{ org_name: 'Northern Railway', org_city: 'Delhi' }],
  };
  it('round-trips engine dates through datetime-local inputs', () => {
    expect(toInputDate('2026/11/20 10:00:00')).toBe('2026-11-20T10:00');
    expect(toEngineDate('2026-12-05T15:30')).toBe('2026/12/05 15:30:00');
    expect(toInputDate('soon')).toBe('');
  });
  it('sends only changed fields, in the engine shape', () => {
    const initial = formValues(record);
    const fields = toFields({ ...initial, est_amount: '125000', cpvs: '34940000, 45000000', org_name: 'Northern Railway (Delhi)', notice_deadline: '2026-12-05T15:00' }, initial, record);
    expect(fields).toEqual({
      est_amount: 125000, netbudgetlc: 125000,
      cpvs: [{ cpv_code: '34940000' }, { cpv_code: '45000000' }],
      customer_details: [{ org_name: 'Northern Railway (Delhi)', org_city: 'Delhi' }],
      notice_deadline: '2026/12/05 15:00:00', is_deadline_assumed: false,
    });
    expect(toFields(initial, initial, record)).toEqual({});
  });
});

describe('navigation (RBAC in the UI)', () => {
  const labels = (role) => visibleNav(role).flatMap((g) => g.items.map((i) => i.label));
  it('hides admin and operator areas from viewers', () => {
    expect(labels('Viewer')).not.toContain('Identity & Access');
    expect(labels('Viewer')).not.toContain('Data Ingestion');
    expect(labels('Reviewer')).toContain('Data Ingestion');
    expect(labels('Reviewer')).not.toContain('Identity & Access');
    expect(labels('Admin')).toContain('Identity & Access');
  });
});

describe('DataTable', () => {
  const columns = [{ key: 'name', header: 'Name', sortKey: 'name' }, { key: 'value', header: 'Value', align: 'right' }];
  const rows = [{ id: 1, name: 'Alpha', value: 10 }, { id: 2, name: 'Beta', value: 20 }];
  it('renders rows, sorts and selects', () => {
    const onSort = vi.fn();
    const onSelectedChange = vi.fn();
    render(<DataTable columns={columns} rows={rows} sort="name" order="desc" onSort={onSort} selectable selected={new Set()} onSelectedChange={onSelectedChange} />);
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /name/i }));
    expect(onSort).toHaveBeenCalledWith('name', 'asc');
    fireEvent.click(screen.getByLabelText('Select all rows on this page'));
    expect([...onSelectedChange.mock.calls[0][0]]).toEqual([1, 2]);
  });
  it('shows an error state with retry', () => {
    const onRetry = vi.fn();
    render(<DataTable columns={columns} rows={[]} error={{ title: 'Boom', detail: 'Database unavailable', status: 503 }} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('Dropzone validation', () => {
  it('rejects wrong types and oversize files before upload', () => {
    const onFiles = vi.fn();
    const { container } = render(<Dropzone accept={['json']} maxMb={1} files={[]} onFiles={onFiles} hint="" />);
    const input = container.querySelector('input[type=file]');
    const good = new File(['[]'], 'ted_2026.json', { type: 'application/json' });
    const bad = new File(['x'], 'malware.exe');
    const big = new File([new Uint8Array(2 * 1024 * 1024)], 'huge.json');
    fireEvent.change(input, { target: { files: [good, bad, big] } });
    expect(onFiles).toHaveBeenCalledWith([good]);
    expect(screen.getByRole('alert')).toHaveTextContent('malware.exe');
    expect(screen.getByRole('alert')).toHaveTextContent('larger than 1 MB');
  });
});

describe('status and ledger components', () => {
  it('never conveys status by colour alone', () => {
    render(<StatusBadge value="review" />);
    expect(screen.getByText('In review')).toBeInTheDocument();
  });
  it('renders the completeness ledger legend', () => {
    render(<ReconciliationBar counts={{ valid: 5, review: 2, failed: 1, duplicate: 1, unchanged: 0, pending: 0 }} total={9} />);
    const legend = screen.getByText('Total').closest('ul');
    expect(within(legend).getByText('Duplicate')).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', expect.stringContaining('Valid 5'));
  });
});

describe('theme engine', () => {
  function Switcher() {
    const theme = useTheme();
    return <button type="button" onClick={() => theme.update({ theme: 'emerald', mode: 'dark', density: 'compact' })}>switch</button>;
  }
  it('applies theme, mode and density to the document', () => {
    render(<MemoryRouter><ThemeProvider><Switcher /></ThemeProvider></MemoryRouter>);
    fireEvent.click(screen.getByText('switch'));
    expect(document.documentElement.dataset.theme).toBe('emerald');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.density).toBe('compact');
    expect(JSON.parse(localStorage.getItem('prism.appearance')).theme).toBe('emerald');
  });
});
