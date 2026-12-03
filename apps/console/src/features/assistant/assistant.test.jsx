import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { applyEvent } from './lib/chatEvents.js';
import {
  acceptFile, aiPathSet, describePaste, groupChats, parseAttachments, recordToInputs, scraperRecords, scriptLabel, usageSummary,
} from './lib/format.js';
import { SSEParser } from './lib/sse.js';
import { Composer } from './components/Composer.jsx';

vi.mock('../../shared/api/api.js', () => ({ api: { assistant: {} } }));
vi.mock('../../app/providers/ToastProvider.jsx', () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));

describe('SSE parser', () => {
  it('handles events split across chunks, CRLF, keep-alives and bad JSON', () => {
    const p = new SSEParser();
    expect(p.push('event: tok')).toEqual([]);
    expect(p.push('en\r\ndata: {"text":"A"}\r\n\r\n: keep-alive\n\nevent: x\ndata: {bad\n\n')).toEqual([{ event: 'token', data: { text: 'A' } }]);
    expect(p.push('event: done\ndata: {}\n\n')).toEqual([{ event: 'done', data: {} }]);
  });
});

describe('applyEvent', () => {
  const base = { id: 'tmp', role: 'assistant', content: '', results: [], batches: [] };
  it('accumulates tokens, stages, results and merges batch progress', () => {
    let m = applyEvent(base, { event: 'token', data: { text: 'Hel' } });
    m = applyEvent(m, { event: 'token', data: { text: 'lo' } });
    m = applyEvent(m, { event: 'stage', data: { stage: 'rules', label: 'Rules' } });
    m = applyEvent(m, { event: 'result', data: { result: { result_id: 'r1' } } });
    m = applyEvent(m, { event: 'batch', data: { batch: { id: 'b1', done: 1, total: 5 } } });
    m = applyEvent(m, { event: 'batch', data: { batch: { id: 'b1', done: 5 } } });
    expect(m.content).toBe('Hello');
    expect(m.stages.at(-1).label).toBe('Rules');
    expect(m.results).toHaveLength(1);
    expect(m.batches).toEqual([{ id: 'b1', done: 5, total: 5 }]);
  });
  it('records questions, errors and the saved id', () => {
    let m = applyEvent(base, { event: 'question', data: { question: { options: [] } } });
    m = applyEvent(m, { event: 'error', data: { message: 'boom' } });
    m = applyEvent(m, { event: 'assistant_message', data: { id: 'saved' } });
    expect(m).toMatchObject({ question: { options: [] }, error: 'boom', id: 'saved' });
  });
});

describe('assistant formatting', () => {
  it('detects long pasted HTML and JSON', () => {
    expect(describePaste('short').pasted).toBeNull();
    expect(describePaste(`extract this <html>${'x'.repeat(2100)}</html>`)).toMatchObject({ kind: 'HTML', instruction: 'extract this' });
    expect(describePaste(JSON.stringify([{ notice_text: 'x'.repeat(2100) }])).kind).toBe('JSON');
  });
  it('maps AI field names to viewer paths', () => {
    expect([...aiPathSet(['lot_details[0].lot_title', 'customer_details.org_name'])]).toEqual(['lot_details.0.lot_title', 'customer_details.0.org_name']);
  });
  it('groups chats by date', () => {
    const now = new Date('2026-11-30T12:00:00');
    const groups = groupChats([{ id: 1, updated_at: '2026-11-30T08:00:00' }, { id: 2, updated_at: '2026-11-29T08:00:00' }, { id: 3, updated_at: '2026-01-01T08:00:00' }], now);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'Older']);
  });
  it('summarises AI usage', () => {
    expect(usageSummary({ calls: 0, cached_calls: 0 }, 'rules')).toBe('No AI cost');
    expect(usageSummary({ calls: 2, cached_calls: 0, failed_calls: 1, input_tokens: 12000, output_tokens: 800, cost_usd: 0.06, models: ['litellm_proxy/dgmarket-default'] }, 'litellm'))
      .toBe('litellm_proxy/dgmarket-default: 2 calls (1 failed) · 12.0k in / 800 out · $0.06');
  });
  it('labels sources like the assistant does', () => expect(scriptLabel('in_ireps_spn')).toBe('IREPS (India) · tender notice'));
  it('checks file type and size', () => {
    expect(acceptFile(new File(['x'], 'a.exe'), 25)).toMatch(/upload HTML/);
    expect(acceptFile(new File(['x'], 'notice_text'), 25)).toBeNull();
    expect(acceptFile(new File([], 'a.pdf'), 25)).toMatch(/empty/);
  });
});

describe('five-input helpers', () => {
  it('accepts attachment URLs (one per line) or a JSON list', () => {
    expect(parseAttachments('')).toEqual({ value: [] });
    expect(parseAttachments('https://x.org/a/NIT%201.pdf').value).toEqual([{ external_url: 'https://x.org/a/NIT%201.pdf', file_name: 'NIT 1.pdf' }]);
    expect(parseAttachments('[{"external_url":"https://x.org/b.pdf"}, "https://x.org/c.pdf"]').value).toHaveLength(2);
    expect(parseAttachments('not a url').error).toMatch(/not a URL/);
    expect(parseAttachments('[1,').error).toMatch(/not valid JSON/);
  });
  it('reads scraper exports (array, wrapper object, JSON Lines) into the five inputs', () => {
    const rec = { notice_text: '<p>n</p>', notice_url: 'https://u', attachments: [{ external_url: 'https://a' }], script_name: 'in_ireps_spn', crawled_at: '30/01/2026 10:30' };
    expect(scraperRecords(JSON.stringify({ data: [rec, rec] }))).toHaveLength(2);
    expect(scraperRecords(`${JSON.stringify(rec)}\n${JSON.stringify(rec)}\n`, 'x.jsonl')).toHaveLength(2);
    expect(recordToInputs(rec)).toEqual({ notice_text: '<p>n</p>', notice_url: 'https://u', attachments: JSON.stringify(rec.attachments, null, 2),
      script_name: 'in_ireps_spn', crawled_at: '30/01/2026 10:30' });
  });
});

describe('Composer', () => {
  it('sends on Enter, keeps Shift+Enter for new lines, and shows Stop while busy', () => {
    const onSend = vi.fn();
    const { rerender } = render(<Composer busy={false} onSend={onSend} onStop={() => {}} />);
    const box = screen.getByLabelText('Message');
    fireEvent.change(box, { target: { value: 'extract this' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('extract this', []);
    rerender(<Composer busy onSend={onSend} onStop={() => {}} />);
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });
  it('is disabled while the assistant is not available', () => {
    render(<Composer busy={false} disabled onSend={() => {}} onStop={() => {}} />);
    expect(screen.getByLabelText('Message')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });
});
