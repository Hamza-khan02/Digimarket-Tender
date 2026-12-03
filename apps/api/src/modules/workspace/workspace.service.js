/** Personal workspace: appearance preferences and alert settings. */
import { db } from '../../core/db/database.js';

export const THEMES = ['navy', 'ocean', 'emerald', 'violet', 'crimson', 'amber', 'contrast'];
export const ALERT_TYPES = ['run.finished', 'run.failed', 'review.new', 'tender.assigned', 'comment.mention', 'watch.closing', 'source.down'];

const DEFAULTS = { mode: 'system', theme: 'navy', density: 'comfortable', textSize: 'M', sidebarCollapsed: false,
  closingSoonDays: 3, alerts: Object.fromEntries(ALERT_TYPES.map((t) => [t, true])) };

export async function getPreferences(userId) {
  const row = await db.one('SELECT * FROM workspace.UserPreferences WHERE UserId = @userId', { userId });
  if (!row) return { ...DEFAULTS };
  let alerts = DEFAULTS.alerts;
  try {
    alerts = { ...DEFAULTS.alerts, ...(row.AlertPrefsJson ? JSON.parse(row.AlertPrefsJson) : {}) };
  } catch {
    /* keep defaults */
  }
  return { mode: row.Mode, theme: row.Theme, density: row.Density, textSize: row.TextSize,
    sidebarCollapsed: Boolean(row.SidebarCollapsed), closingSoonDays: row.ClosingSoonDays, alerts };
}

export async function savePreferences(userId, patch) {
  const next = { ...(await getPreferences(userId)), ...patch, alerts: { ...(await getPreferences(userId)).alerts, ...(patch.alerts ?? {}) } };
  await db.query(
    `MERGE workspace.UserPreferences WITH (HOLDLOCK) AS t USING (SELECT @userId AS UserId) AS s ON t.UserId = s.UserId
     WHEN MATCHED THEN UPDATE SET Mode = @mode, Theme = @theme, Density = @density, [TextSize] = @textSize,
          SidebarCollapsed = @collapsed, ClosingSoonDays = @closing, AlertPrefsJson = @alerts, UpdatedAt = SYSUTCDATETIME()
     WHEN NOT MATCHED THEN INSERT (UserId, Mode, Theme, Density, [TextSize], SidebarCollapsed, ClosingSoonDays, AlertPrefsJson)
          VALUES (@userId, @mode, @theme, @density, @textSize, @collapsed, @closing, @alerts);`,
    { userId, mode: next.mode, theme: next.theme, density: next.density, textSize: next.textSize,
      collapsed: next.sidebarCollapsed ? 1 : 0, closing: next.closingSoonDays, alerts: JSON.stringify(next.alerts) },
  );
  return next;
}
