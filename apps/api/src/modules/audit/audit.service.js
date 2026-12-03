/** Audit trail (ops.AuditLog). Security events are awaited; others are fire-and-forget. */
import { db } from '../../core/db/database.js';
import { logger } from '../../core/logging/logger.js';

export async function audit(req, action, { entityType, entityId, outcome = 'success', details, userId } = {}) {
  try {
    await db.query(
      `INSERT INTO ops.AuditLog (UserId, Action, EntityType, EntityId, Outcome, DetailsJson, Ip, UserAgent, RequestId)
       VALUES (@userId, @action, @entityType, @entityId, @outcome, @details, @ip, @ua, @requestId)`,
      {
        userId: userId ?? req?.user?.id ?? null,
        action,
        entityType: entityType ?? null,
        entityId: entityId === undefined || entityId === null ? null : String(entityId),
        outcome,
        details: details ? JSON.stringify(details) : null,
        ip: req?.ip?.slice(0, 45) ?? null,
        ua: req?.get?.('user-agent')?.slice(0, 300) ?? null,
        requestId: req?.id ?? null,
      },
    );
  } catch (err) {
    logger.error({ err, action }, 'audit write failed');
  }
}

/** Non-blocking variant for high-volume, low-risk events. */
export function auditAsync(req, action, options) {
  void audit(req, action, options);
}
