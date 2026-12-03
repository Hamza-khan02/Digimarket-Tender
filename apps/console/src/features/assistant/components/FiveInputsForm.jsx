/**
 * The five scraper inputs -> one validated DGMarket record.
 * notice_text, notice_url, attachments, script_name, crawled_at - typed in, loaded from a page file,
 * or filled from a record of a scraper export.
 */
import { useRef, useState } from 'react';
import { Clock, Eraser, FileUp, FileJson, Play } from 'lucide-react';
import { Button, ErrorState, Field, Input, Select, Spinner, Textarea } from '../../../shared/ui/index.js';
import { useAssistant } from '../AssistantProvider.jsx';
import { nowIso, parseAttachments, recordToInputs, scriptLabel, scraperRecords } from '../lib/format.js';
import { ResultCard } from './ResultCard.jsx';

const MAX_TEXT_FILE = 25 * 1024 * 1024;

function validate(inputs, scriptNames) {
  const errors = {};
  if (!inputs.notice_text.trim()) errors.notice_text = 'Paste the notice page (HTML or text), or load it from a file.';
  if (!inputs.notice_url.trim()) errors.notice_url = 'The notice URL is required by the DGMarket schema (it is also used to fetch attachments).';
  else if (!/^https?:\/\/\S+$/i.test(inputs.notice_url.trim())) errors.notice_url = 'Use a full http(s) URL.';
  if (!inputs.script_name) errors.script_name = 'Choose the source and notice type.';
  else if (scriptNames.length && !scriptNames.includes(inputs.script_name)) errors.script_name = `"${inputs.script_name}" is not a known source.`;
  const attachments = parseAttachments(inputs.attachments);
  if (attachments.error) errors.attachments = attachments.error;
  return { errors, attachments: attachments.value };
}

export function FiveInputsForm() {
  const a = useAssistant();
  const { inputs, setInputs, extraction } = a;
  const scriptNames = a.status?.scriptNames ?? [];
  const ready = a.status?.state === 'ready';
  const [errors, setErrors] = useState({});
  const [fileRecords, setFileRecords] = useState(null);
  const [fileProblem, setFileProblem] = useState(null);
  const scraperPicker = useRef(null);
  const textPicker = useRef(null);
  const set = (key) => (e) => setInputs((v) => ({ ...v, [key]: e.target.value }));

  const pickRecord = (records, index) => {
    const record = records[index];
    const filled = recordToInputs(record);
    setInputs(filled);
    setErrors({});
    a.clearExtraction();
    if (filled.script_name && scriptNames.length && !scriptNames.includes(filled.script_name)) {
      setErrors({ script_name: `This record's script_name "${filled.script_name}" is not a known source - choose one.` });
    }
  };

  const loadScraperFile = async (file) => {
    setFileProblem(null);
    try {
      if (file.size > MAX_TEXT_FILE) throw new Error('The file is larger than 25 MB.');
      const records = scraperRecords(await file.text(), file.name).filter((r) => r && typeof r === 'object');
      if (!records.length) throw new Error('No records found in this file.');
      if (!records.some((r) => r.notice_text ?? r.html ?? r.content ?? r.body)) throw new Error('These records have no notice_text.');
      setFileRecords({ name: file.name, records, index: 0 });
      pickRecord(records, 0);
    } catch (err) {
      setFileRecords(null);
      setFileProblem(err instanceof SyntaxError ? `${file.name} is not valid JSON.` : err.message);
    }
  };

  const loadNoticeFile = async (file) => {
    if (file.size > MAX_TEXT_FILE) {
      setErrors((e) => ({ ...e, notice_text: 'The file is larger than 25 MB.' }));
      return;
    }
    const text = await file.text();
    setInputs((v) => ({ ...v, notice_text: text }));
    setErrors((e) => ({ ...e, notice_text: undefined }));
  };

  const submit = (e) => {
    e.preventDefault();
    const { errors: found, attachments } = validate(inputs, scriptNames);
    setErrors(found);
    if (Object.keys(found).length) return;
    void a.extract({
      notice_text: inputs.notice_text,
      notice_url: inputs.notice_url.trim(),
      attachments,
      script_name: inputs.script_name,
      crawled_at: inputs.crawled_at.trim() || null,
    });
  };

  return (
    <div className="space-y-4">
      <form onSubmit={submit} noValidate className="space-y-4" aria-label="Five scraper inputs">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border-strong bg-surface-2/50 px-3 py-2.5">
          <FileJson className="size-4 text-fg-3" aria-hidden />
          <span className="min-w-0 flex-1 text-sm text-fg-2">
            {fileRecords ? <>Filled from <b className="text-fg">{fileRecords.name}</b></> : 'Have a scraper export? Fill all five inputs from one of its records.'}
          </span>
          {fileRecords && fileRecords.records.length > 1 && (
            <Select aria-label="Record" className="h-9 w-auto max-w-[16rem]" value={fileRecords.index}
              onChange={(e) => { const index = Number(e.target.value); setFileRecords((f) => ({ ...f, index })); pickRecord(fileRecords.records, index); }}>
              {fileRecords.records.map((r, i) => (
                <option key={`record-${i}`} value={i}>Record {i + 1} of {fileRecords.records.length}{r.script_name ? ` · ${r.script_name}` : ''}</option>
              ))}
            </Select>
          )}
          <input ref={scraperPicker} type="file" accept=".json,.jsonl,application/json" hidden data-testid="scraper-file-input"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadScraperFile(f); e.target.value = ''; }} />
          <Button variant="secondary" size="sm" icon={FileUp} onClick={() => scraperPicker.current?.click()}>Fill from a scraper file</Button>
          {fileProblem && <p className="w-full text-xs text-bad" role="alert">{fileProblem}</p>}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="script_name (source · notice type)" required error={errors.script_name}>
            {(id) => (
              <Select id={id} value={inputs.script_name} onChange={set('script_name')} aria-invalid={Boolean(errors.script_name)} disabled={!scriptNames.length}>
                <option value="">{scriptNames.length ? 'Choose a source…' : 'Loading sources…'}</option>
                {scriptNames.map((name) => <option key={name} value={name}>{scriptLabel(name)} — {name}</option>)}
                {inputs.script_name && !scriptNames.includes(inputs.script_name) && <option value={inputs.script_name}>{inputs.script_name} (unknown)</option>}
              </Select>
            )}
          </Field>
          <Field label="crawled_at" hint="When the scraper fetched the page. ISO 8601, 30/01/2026 10:30, … Empty = now." error={errors.crawled_at}>
            {(id) => (
              <div className="flex gap-2">
                <Input id={id} value={inputs.crawled_at} onChange={set('crawled_at')} placeholder="2026-01-30T10:30:00Z" className="font-mono text-xs sm:text-sm" />
                <Button variant="secondary" icon={Clock} onClick={() => setInputs((v) => ({ ...v, crawled_at: nowIso() }))}>Now</Button>
              </div>
            )}
          </Field>
        </div>

        <Field label="notice_url" required error={errors.notice_url}>
          {(id) => <Input id={id} type="url" inputMode="url" value={inputs.notice_url} onChange={set('notice_url')} aria-invalid={Boolean(errors.notice_url)}
            placeholder="https://www.find-tender.service.gov.uk/Notice/…" />}
        </Field>

        <Field label="attachments" hint='Optional. One URL per line, or the scraper JSON list, e.g. [{"external_url": "https://…/nit.pdf", "file_name": "NIT"}].' error={errors.attachments}>
          {(id) => <Textarea id={id} rows={3} value={inputs.attachments} onChange={set('attachments')} aria-invalid={Boolean(errors.attachments)}
            className="font-mono text-xs" placeholder="https://ireps.gov.in/…/viewNitPdf_5260497.pdf" spellCheck={false} />}
        </Field>

        <Field label="notice_text" required error={errors.notice_text}
          hint={inputs.notice_text ? `${inputs.notice_text.length.toLocaleString('en')} characters` : 'The notice page as HTML or plain text, exactly as the scraper captured it.'}>
          {(id) => (
            <div className="space-y-2">
              <Textarea id={id} rows={8} value={inputs.notice_text} onChange={set('notice_text')} aria-invalid={Boolean(errors.notice_text)}
                className="font-mono text-xs" placeholder="<html>… the notice page …</html>" spellCheck={false} />
              <input ref={textPicker} type="file" accept=".html,.htm,.txt,.xml,text/html,text/plain" hidden data-testid="notice-file-input"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadNoticeFile(f); e.target.value = ''; }} />
              <Button variant="ghost" size="sm" icon={FileUp} onClick={() => textPicker.current?.click()}>Load notice_text from an .html / .txt file</Button>
            </div>
          )}
        </Field>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Button type="submit" icon={Play} loading={extraction.loading} disabled={!ready}>Extract tender</Button>
          <Button variant="ghost" icon={Eraser} disabled={extraction.loading}
            onClick={() => { a.resetInputs(); a.clearExtraction(); setErrors({}); setFileRecords(null); setFileProblem(null); }}>Clear</Button>
          {extraction.loading && (
            <span className="inline-flex items-center gap-2 text-sm text-fg-3" role="status">
              <Spinner className="size-4" /> Running the engine rules, attachments{a.status?.aiMode === 'litellm' ? ', AI gap-filling' : ''} and schema validation…
            </span>
          )}
        </div>
      </form>

      {extraction.problem && <ErrorState compact problem={extraction.problem} />}
      {extraction.result && <div aria-live="polite"><ResultCard result={extraction.result} /></div>}
    </div>
  );
}
