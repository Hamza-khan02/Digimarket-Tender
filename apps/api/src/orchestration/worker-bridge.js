/**
 * WorkerBridge - spawns the PRISM Extraction Runtime (Python data plane) and speaks its
 * JSON Lines protocol.
 *
 * * Spawned with an argument array and no shell; a minimal, explicit environment.
 * * stdout is read line by line (records can be MBs long - readline handles that);
 *   stderr is drained continuously into the run log so the child can never block.
 * * Cancel is cooperative first (`cancel` on stdin: in-flight records finish and the
 *   ledger stays exact), then forced after a grace period with `taskkill /T /F`
 *   (the venv python.exe is a launcher with a child interpreter).
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import readline from 'node:readline';
import { env } from '../core/config/env.js';
import { logger } from '../core/logging/logger.js';

const ENV_ALLOW = ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA',
  'APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'HOME', 'LANG'];

export class RuntimeError extends Error {
  constructor(message, { code = 'RUNTIME_FAILED', stderr } = {}) {
    super(message);
    this.code = code;
    this.stderr = stderr;
  }
}

function childEnv() {
  const out = {};
  for (const key of ENV_ALLOW) if (process.env[key] !== undefined) out[key] = process.env[key];
  Object.assign(out, {
    TX_HOME: env.ENGINE_HOME,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1',
    OCR_ENABLED: String(env.OCR_ENABLED),
  });
  if (env.RUNTIME_HTTPS_PROXY) out.HTTPS_PROXY = env.RUNTIME_HTTPS_PROXY;
  return out;
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    child.kill('SIGKILL');
  }
}

export function createWorkerBridge({ command = env.pythonBin, prefixArgs = ['-B', '-m', 'prism_extractor'], cwd = env.runtimeDir } = {}) {
  function launch(args) {
    return spawn(command, [...prefixArgs, ...args], { cwd, env: childEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  }

  /** One-shot command (`validate`, `compose`, `inspect`, `profiles`, `health`) -> result payload. */
  function runOnce(name, { args = [], input, timeoutMs = 60_000 } = {}) {
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = launch([name, ...args]);
      } catch (err) {
        reject(new RuntimeError(`cannot start the extraction runtime: ${err.message}`, { code: 'RUNTIME_UNAVAILABLE' }));
        return;
      }
      let stderr = '';
      let result = null;
      let fatal = null;
      const timer = setTimeout(() => {
        killTree(child);
        reject(new RuntimeError(`runtime ${name} timed out after ${timeoutMs} ms`, { code: 'RUNTIME_TIMEOUT', stderr }));
      }, timeoutMs);
      readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
        if (!line.trim()) return;
        try {
          const message = JSON.parse(line);
          if (message.type === 'result') result = message;
          else if (message.type === 'fatal') fatal = message;
        } catch {
          logger.warn({ line: line.slice(0, 200) }, 'non-protocol output from runtime');
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk.toString()).slice(-20_000);
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new RuntimeError(`cannot start the extraction runtime: ${err.message}`, { code: 'RUNTIME_UNAVAILABLE', stderr }));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (result) {
          const { type, v, ...payload } = result;
          resolve(payload);
        } else {
          reject(new RuntimeError(fatal?.error ?? `runtime ${name} exited with code ${code}`, { stderr }));
        }
      });
      if (input !== undefined) child.stdin.end(JSON.stringify(input));
      else child.stdin.end();
    });
  }

  /**
   * Streaming extraction run. `onEvent` receives every protocol message in order and may
   * return a promise (back-pressure: the stream pauses until it resolves).
   */
  function startExtraction(specPath, { onEvent, logPath, inactivityMs = env.RUN_INACTIVITY_TIMEOUT_MIN * 60_000 }) {
    const child = launch(['extract', '--spec', specPath]);
    const log = logPath ? createWriteStream(logPath, { flags: 'a' }) : null;
    let lastActivity = Date.now();
    let cancelRequested = false;
    let forceTimer = null;
    let stderrTail = '';
    let finished = null;
    let fatal = null;

    child.stderr.on('data', (chunk) => {
      lastActivity = Date.now();
      log?.write(chunk);
      stderrTail = (stderrTail + chunk.toString()).slice(-8000);
    });

    const watchdog = setInterval(() => {
      if (Date.now() - lastActivity > inactivityMs) {
        log?.write(`\n[prism] no activity for ${inactivityMs / 1000}s - stopping runtime\n`);
        killTree(child);
      }
    }, 5_000);
    watchdog.unref?.();

    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    const consumed = (async () => {
      for await (const line of lines) {
        lastActivity = Date.now();
        if (!line.trim()) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          log?.write(`[prism] unparseable protocol line: ${line.slice(0, 200)}\n`);
          continue;
        }
        if (message.type === 'finished') finished = message;
        if (message.type === 'fatal') fatal = message;
        await onEvent(message);
      }
    })();

    const done = new Promise((resolve) => {
      child.on('error', (err) => {
        fatal = { error: `cannot start the extraction runtime: ${err.message}` };
      });
      child.on('close', async (code, signal) => {
        clearInterval(watchdog);
        clearTimeout(forceTimer);
        try {
          await consumed;
        } catch (err) {
          fatal ??= { error: `result handling failed: ${err.message}` };
        }
        log?.end();
        resolve({ code, signal, finished, fatal, cancelRequested, stderrTail });
      });
    });

    return {
      pid: child.pid,
      done,
      cancel(graceMs = 10_000) {
        if (cancelRequested) return;
        cancelRequested = true;
        try {
          child.stdin.write('cancel\n');
        } catch {
          /* stdin already closed */
        }
        forceTimer = setTimeout(() => killTree(child), graceMs);
      },
    };
  }

  return { runOnce, startExtraction };
}
