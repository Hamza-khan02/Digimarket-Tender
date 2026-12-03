/** Background jobs: housekeeping, watchlist deadline alerts and source health checks. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { db } from '../core/db/database.js';
import { env } from '../core/config/env.js';
import { logger } from '../core/logging/logger.js';
import { purgeExpiredRevocations } from '../core/security/session-guard.js';
import { notifyUser } from '../modules/notifications/notifications.service.js';
import { checkSourceHealth } from '../modules/registry/registry.routes.js';
import { getSetting } from '../modules/system/settings.service.js';

const timers = [];

function every(ms, name, fn, { runNow = false } = {}) {
  const run = () => Promise.resolve().then(fn).catch((err) => logger.error({ err, job: name }, 'scheduled job failed'));
  const timer = setInterval(run, ms);
  timer.unref?.();
  timers.push(timer);
  if (runNow) setTimeout(run, 5_000).unref?.();
}

export async function housekeeping() {
  await purgeExpiredRevocations();
  await db.query(`DELETE FROM iam.RefreshTokens WHERE ExpiresAt < DATEADD(day, -30, SYSUTCDATETIME())`);
  const incoming = path.join(env.storage.uploads, '_incoming');
  for (const name of await fs.readdir(incoming).catch(() => [])) {
    const file = path.join(incoming, name);
    const stat = await fs.stat(file).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > 24 * 3_600_000) await fs.rm(file, { force: true });
  }
}

export async function watchlistAlerts() {
  const due = await db.many(
    `SELECT w.UserId, w.TenderId, t.NoticeDeadline, LEFT(COALESCE(t.NoticeTitle, t.LocalTitle), 150) AS Title
       FROM workspace.Watchlist w
       JOIN tender.Tenders t ON t.Id = w.TenderId
       JOIN iam.Users u ON u.Id = w.UserId AND u.IsActive = 1
       LEFT JOIN workspace.UserPreferences p ON p.UserId = w.UserId
      WHERE t.DeletedAt IS NULL AND t.Status <> N'rejected'
        AND t.NoticeDeadline >= SYSUTCDATETIME()
        AND t.NoticeDeadline < DATEADD(day, ISNULL(p.ClosingSoonDays, 3), SYSUTCDATETIME())
        AND (w.LastAlertAt IS NULL OR w.LastAlertAt < DATEADD(hour, -20, SYSUTCDATETIME()))`,
  );
  for (const item of due) {
    const days = Math.max(0, Math.round((new Date(item.NoticeDeadline) - Date.now()) / 86_400_000));
    await notifyUser(item.UserId, {
      type: 'watch.closing', severity: 'warning',
      title: `Closing ${days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}: TND-${String(item.TenderId).padStart(6, '0')}`,
      message: item.Title, link: `/tenders/${item.TenderId}`,
    });
    await db.query('UPDATE workspace.Watchlist SET LastAlertAt = SYSUTCDATETIME() WHERE UserId = @u AND TenderId = @t',
      { u: item.UserId, t: item.TenderId });
  }
  return due.length;
}

let lastHealthRun = 0;
export async function scheduledHealthChecks() {
  const minutes = await getSetting('health.intervalMinutes', 360);
  if (!minutes || Date.now() - lastHealthRun < minutes * 60_000) return;
  lastHealthRun = Date.now();
  const sources = await db.many('SELECT * FROM registry.Sources WHERE IsActive = 1 AND BaseUrl IS NOT NULL');
  for (const source of sources) await checkSourceHealth(source);
}

export function startSchedulers() {
  every(10 * 60_000, 'housekeeping', housekeeping, { runNow: true });
  every(60 * 60_000, 'watchlist-alerts', watchlistAlerts, { runNow: true });
  every(5 * 60_000, 'source-health', scheduledHealthChecks);
}

export function stopSchedulers() {
  for (const timer of timers.splice(0)) clearInterval(timer);
}
