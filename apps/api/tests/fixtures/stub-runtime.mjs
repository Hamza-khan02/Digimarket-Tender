// Stands in for `python -m prism_extractor` in unit tests: speaks the same JSONL protocol.
import readline from 'node:readline';

const [command] = process.argv.slice(2);
const emit = (message) => process.stdout.write(`${JSON.stringify({ v: 1, ...message })}\n`);

if (command === 'health') {
  emit({ type: 'result', runtime_version: 'stub', extractors: ['in_ireps'], ocr_available: false });
} else if (command === 'validate') {
  let input = '';
  process.stdin.on('data', (c) => { input += c; });
  process.stdin.on('end', () => {
    const payload = JSON.parse(input);
    const errors = payload.record.cpvs?.length ? [] : [{ field: 'cpvs', path: 'cpvs', reason: 'schema_violation', detail: '[] should be non-empty' }];
    emit({ type: 'result', errors, valid: !errors.length, identifier_suggestion: null, record_json: JSON.stringify(payload.record) });
  });
} else if (command === 'boom') {
  process.stderr.write('Traceback: something broke\n');
  emit({ type: 'fatal', error: 'RuntimeError: something broke' });
  process.exit(2);
} else if (command === 'extract') {
  let cancelled = false;
  readline.createInterface({ input: process.stdin }).on('line', (line) => { if (line.trim() === 'cancel') cancelled = true; });
  emit({ type: 'started', total: 3, engine_fingerprint: 'f'.repeat(64), engine_version: 'stub' });
  let sent = 0;
  const timer = setInterval(() => {
    if (cancelled || sent === 3) {
      clearInterval(timer);
      emit({ type: 'finished', counts: { valid: sent }, pending: 3 - sent, cancelled });
      process.exit(0);
    }
    emit({ type: 'record', index: sent, outcome: 'valid', document_id: 1, file: 'x.json', record_json: '{"a":1.0}' });
    process.stderr.write(`processed ${sent}\n`);
    sent += 1;
  }, 60);
}
