/** Structured logging (pino) with secret redaction. */
import pino from 'pino';
import { env } from '../config/env.js';

const redact = {
  paths: [
    'password', '*.password', '*.currentPassword', '*.newPassword', '*.code', '*.recoveryCode',
    'token', '*.token', '*.accessToken', '*.refreshToken', 'headers.cookie', 'headers.authorization',
    'req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', '*.mfaSecret',
  ],
  censor: '[redacted]',
};

let transport;
if (env.NODE_ENV === 'development') {
  try {
    await import('pino-pretty');
    transport = { target: 'pino-pretty', options: { colorize: true, singleLine: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname,service' } };
  } catch {
    transport = undefined; // pino-pretty is a dev dependency; fall back to JSON lines
  }
}

export const logger = pino({ level: env.LOG_LEVEL, redact, base: { service: 'prism-api' }, transport });

export function childLogger(bindings) {
  return logger.child(bindings);
}
