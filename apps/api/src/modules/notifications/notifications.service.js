/**
 * Notifications: persisted per user (ops.Notifications) and pushed live over SSE.
 * Role-wide alerts are fanned out to each active user of the role at creation time,
 * so read/unread state is always per user.
 */
import { db } from '../../core/db/database.js';
import { logger } from '../../core/logging/logger.js';
import { ROLE_IDS } from '../../core/security/roles.js';
import { hub } from '../realtime/event-hub.js';

async function wantsAlert(userId, type) {
  const row = await db.one('SELECT AlertPrefsJson FROM workspace.UserPreferences WHERE UserId = @userId', { userId });
  if (!row?.AlertPrefsJson) return true;
  try {
    return JSON.parse(row.AlertPrefsJson)[type] !== false;
  } catch {
    return true;
  }
}

export async function notifyUser(userId, { type, title, message = null, link = null, severity = 'info' }) {
  try {
    if (!(await wantsAlert(userId, type))) return;
    const row = await db.one(
      `INSERT INTO ops.Notifications (UserId, Type, Severity, Title, Message, Link)
       OUTPUT inserted.Id, inserted.CreatedAt
       VALUES (@userId, @type, @severity, @title, @message, @link)`,
      { userId, type, severity, title: title.slice(0, 200), message: message?.slice(0, 1000) ?? null, link },
    );
    hub.toUser(userId, 'notification', { id: row.Id, type, severity, title, message, link, isRead: false, createdAt: row.CreatedAt });
  } catch (err) {
    logger.error({ err, type }, 'notification failed');
  }
}

export async function notifyRoles(roles, payload, { exceptUserId } = {}) {
  const roleIds = roles.map((r) => ROLE_IDS[r]).filter(Boolean);
  if (!roleIds.length) return;
  const users = await db.many(
    `SELECT Id FROM iam.Users WHERE IsActive = 1 AND RoleId IN (${roleIds.map((_, i) => `@r${i}`).join(', ')})`,
    Object.fromEntries(roleIds.map((id, i) => [`r${i}`, id])),
  );
  await Promise.all(users.filter((u) => u.Id !== exceptUserId).map((u) => notifyUser(u.Id, payload)));
}
