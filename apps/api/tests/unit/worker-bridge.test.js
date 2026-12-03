import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createWorkerBridge, RuntimeError } from '../../src/orchestration/worker-bridge.js';

const stub = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/stub-runtime.mjs');
const bridge = createWorkerBridge({ command: process.execPath, prefixArgs: [stub], cwd: os.tmpdir() });

describe('WorkerBridge', () => {
  it('runs one-shot commands and returns the result payload', async () => {
    const health = await bridge.runOnce('health');
    expect(health).toMatchObject({ runtime_version: 'stub', extractors: ['in_ireps'] });
  });

  it('sends JSON on stdin for validate', async () => {
    const result = await bridge.runOnce('validate', { input: { record: { cpvs: [] } } });
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatchObject({ field: 'cpvs', reason: 'schema_violation' });
  });

  it('turns a fatal message into a RuntimeError with the stderr tail', async () => {
    const error = await bridge.runOnce('boom').catch((e) => e);
    expect(error).toBeInstanceOf(RuntimeError);
    expect(error.message).toContain('something broke');
    expect(error.stderr).toContain('Traceback');
  });

  it('reports a missing interpreter as RUNTIME_UNAVAILABLE', async () => {
    const broken = createWorkerBridge({ command: path.join(os.tmpdir(), 'no-such-python.exe'), prefixArgs: [] });
    const error = await broken.runOnce('health').catch((e) => e);
    expect(error.code).toBe('RUNTIME_UNAVAILABLE');
  });

  it('streams extraction events in order and writes the runtime log', async () => {
    const logPath = path.join(os.tmpdir(), `prism-bridge-${process.pid}.log`);
    const events = [];
    const handle = bridge.startExtraction('spec.json', { logPath, onEvent: async (e) => { events.push(e.type); } });
    const outcome = await handle.done;
    expect(events).toEqual(['started', 'record', 'record', 'record', 'finished']);
    expect(outcome.finished.pending).toBe(0);
    expect(fs.readFileSync(logPath, 'utf8')).toContain('processed 2');
  });

  it('cancels cooperatively: in-flight work finishes and pending is reported', async () => {
    const events = [];
    const handle = bridge.startExtraction('spec.json', {
      onEvent: async (e) => {
        events.push(e);
        if (e.type === 'record' && e.index === 0) handle.cancel(5_000);
      },
    });
    const outcome = await handle.done;
    expect(outcome.cancelRequested).toBe(true);
    expect(outcome.finished.cancelled).toBe(true);
    expect(outcome.finished.pending).toBeGreaterThan(0);
  });
});
