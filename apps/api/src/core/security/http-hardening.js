/** Security headers (helmet), CORS allow-list and rate limits. */
import cors from 'cors';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import helmet from 'helmet';
import { env } from '../config/env.js';
import { problems, sendProblem } from '../http/problem.js';

export function securityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // style attributes are used by charts and the theme engine; scripts stay strict
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(env.isProduction ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: env.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
}

export function permissionsPolicy(_req, res, next) {
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  next();
}

export function corsPolicy() {
  return cors({
    origin(origin, callback) {
      if (!origin || env.CORS_ORIGIN.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'If-Match', 'X-Request-Id'],
    exposedHeaders: ['ETag', 'X-Request-Id', 'Content-Disposition'],
    maxAge: 600,
  });
}

const limiter = ({ enforceInTests = false, ...options }) =>
  rateLimit({
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => sendProblem(res, req, problems.tooMany(options.message)),
    skip: () => env.isTest && !enforceInTests,
    ...options,
  });

const userOrIp = (req) => (req.user ? `u:${req.user.id}` : `ip:${ipKeyGenerator(req.ip)}`);

export const rateLimits = {
  global: limiter({ windowMs: 60_000, limit: 600, message: 'Too many requests from this address.' }),
  login: limiter({
    windowMs: 15 * 60_000,
    limit: 10,
    enforceInTests: true,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.email ?? '').toLowerCase()}`,
    message: 'Too many sign-in attempts. Wait a few minutes and try again.',
  }),
  upload: limiter({ windowMs: 60 * 60_000, limit: 120, keyGenerator: userOrIp, message: 'Upload rate limit reached.' }),
  export: limiter({ windowMs: 10 * 60_000, limit: 30, keyGenerator: userOrIp, message: 'Export rate limit reached.' }),
  runtime: limiter({ windowMs: 60_000, limit: 60, keyGenerator: userOrIp, message: 'Too many processing requests.' }),
  assistant: limiter({ windowMs: 60_000, limit: 30, keyGenerator: userOrIp, message: 'Too many assistant requests. Wait a minute.' }),
};
