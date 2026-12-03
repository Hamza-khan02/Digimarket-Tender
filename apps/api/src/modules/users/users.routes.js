/** Identity & Access administration (Admin only). Users are deactivated, never hard-deleted. */
import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { idParam, likePattern, orderAndPage, paged, pageQuery, SqlFilter } from '../../core/http/toolkit.js';
import { checkPasswordPolicy, hashPassword } from '../../core/security/password-policy.js';
import { CAN, ROLE_IDS, ROLE_NAMES } from '../../core/security/roles.js';
import { authenticate, csrfProtect, invalidateUser } from '../../core/security/session-guard.js';
import { audit } from '../audit/audit.service.js';
import { revokeAllForUser } from '../auth/auth.service.js';

const SORT = { name: 'u.FullName', email: 'u.Email', role: 'u.RoleId', lastLogin: 'u.LastLoginAt', created: 'u.CreatedAt' };
const roleEnum = z.enum(['Admin', 'Reviewer', 'Viewer']);

/** A readable temporary password that satisfies the policy (shown once). */
export function temporaryPassword() {
  const pick = (set, n) => Array.from(randomBytes(n), (b) => set[b % set.length]).join('');
  return `${pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 3)}-${pick('abcdefghijkmnpqrstuvwxyz', 4)}-${pick('23456789', 3)}-${pick('!@#$%*?', 1)}${pick('abcdefghijkmnpqrstuvwxyz', 2)}`;
}

const toUser = (u) => ({
  id: u.Id, email: u.Email, fullName: u.FullName, role: ROLE_NAMES[u.RoleId], isActive: Boolean(u.IsActive),
  mfaEnabled: Boolean(u.MfaEnabled), mustChangePassword: Boolean(u.MustChangePassword),
  lockedUntil: u.LockedUntil && new Date(u.LockedUntil) > new Date() ? u.LockedUntil : null,
  lastLoginAt: u.LastLoginAt, createdAt: u.CreatedAt,
});

async function assertNotLastAdmin(userId) {
  const row = await db.one(
    `SELECT COUNT(*) AS admins FROM iam.Users WHERE RoleId = @admin AND IsActive = 1 AND Id <> @id`,
    { admin: ROLE_IDS.Admin, id: userId },
  );
  if (row.admins === 0) throw problems.conflict('At least one active administrator must remain.', 'LAST_ADMIN');
}

export function createUsersRouter() {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1/users', 'Identity & Access');

  r.get('/', {
    summary: 'List users', roles: CAN.administer,
    query: z.object({ ...pageQuery(SORT, { sort: 'name', order: 'asc' }), q: z.string().max(100).optional(),
      role: roleEnum.optional(), active: z.enum(['true', 'false']).optional() }).strict(),
  }, async (req, res) => {
    const q = req.valid.query;
    const filter = new SqlFilter()
      .when(q.q, '(u.FullName LIKE @q OR u.Email LIKE @q)', { q: q.q ? likePattern(q.q) : null })
      .when(q.role, 'u.RoleId = @role', { role: ROLE_IDS[q.role] })
      .when(q.active, 'u.IsActive = @active', { active: q.active === 'true' ? 1 : 0 });
    const page = orderAndPage(q, SORT, 'u.Id');
    const [rows, total] = await Promise.all([
      db.many(`SELECT u.* FROM iam.Users u ${filter.where} ${page.clause}`, { ...filter.params, ...page.params }),
      db.one(`SELECT COUNT(*) AS n FROM iam.Users u ${filter.where}`, filter.params),
    ]);
    res.json(paged(rows.map(toUser), total.n, q));
  });

  r.post('/', {
    summary: 'Create a user (returns a one-time temporary password unless one is given)', roles: CAN.administer, status: 201,
    body: z.object({ email: z.string().trim().toLowerCase().email().max(254), fullName: z.string().trim().min(2).max(120),
      role: roleEnum, password: z.string().min(1).max(256).optional() }).strict(),
  }, async (req, res) => {
    const { email, fullName, role, password } = req.valid.body;
    const temp = password ?? temporaryPassword();
    const issues = checkPasswordPolicy(temp, { email, fullName });
    if (issues.length) throw problems.unprocessable(issues.join(' '), 'WEAK_PASSWORD');
    const row = await db.one(
      `INSERT INTO iam.Users (Email, FullName, PasswordHash, RoleId, MustChangePassword)
       OUTPUT inserted.* VALUES (@email, @fullName, @hash, @roleId, 1)`,
      { email, fullName, hash: await hashPassword(temp), roleId: ROLE_IDS[role] },
    );
    await audit(req, 'user.created', { entityType: 'user', entityId: row.Id, details: { email, role } });
    res.status(201).json({ user: toUser(row), temporaryPassword: password ? undefined : temp });
  });

  r.put('/:id', {
    summary: 'Update name, role or active state (role change / deactivation ends sessions)', roles: CAN.administer, params: idParam,
    body: z.object({ fullName: z.string().trim().min(2).max(120).optional(), role: roleEnum.optional(), isActive: z.boolean().optional() }).strict(),
  }, async (req, res) => {
    const id = req.valid.params.id;
    const user = await db.one('SELECT * FROM iam.Users WHERE Id = @id', { id });
    if (!user) throw problems.notFound('User');
    const { fullName, role, isActive } = req.valid.body;
    const demoting = role && ROLE_IDS[role] !== user.RoleId && user.RoleId === ROLE_IDS.Admin;
    const deactivating = isActive === false && user.IsActive;
    if (id === req.user.id && (demoting || deactivating)) throw problems.conflict('You cannot demote or deactivate yourself.', 'SELF_LOCKOUT');
    if (demoting || (deactivating && user.RoleId === ROLE_IDS.Admin)) await assertNotLastAdmin(id);
    const securityChange = (role && ROLE_IDS[role] !== user.RoleId) || deactivating;
    const row = await db.one(
      `UPDATE iam.Users SET FullName = COALESCE(@fullName, FullName), RoleId = COALESCE(@roleId, RoleId),
          IsActive = COALESCE(@isActive, IsActive), TokenVersion = TokenVersion + @bump, UpdatedAt = SYSUTCDATETIME()
       OUTPUT inserted.* WHERE Id = @id`,
      { id, fullName: fullName ?? null, roleId: role ? ROLE_IDS[role] : null,
        isActive: isActive === undefined ? null : Number(isActive), bump: securityChange ? 1 : 0 },
    );
    if (securityChange) await revokeAllForUser(id, role ? 'role_changed' : 'deactivated');
    invalidateUser(id);
    await audit(req, 'user.updated', { entityType: 'user', entityId: id, details: req.valid.body });
    res.json(toUser(row));
  });

  r.post('/:id/reset-password', { summary: 'Issue a temporary password and end all sessions', roles: CAN.administer, params: idParam },
    async (req, res) => {
      const user = await db.one('SELECT * FROM iam.Users WHERE Id = @id', { id: req.valid.params.id });
      if (!user) throw problems.notFound('User');
      const temp = temporaryPassword();
      await db.query(
        `UPDATE iam.Users SET PasswordHash = @hash, MustChangePassword = 1, TokenVersion = TokenVersion + 1,
            FailedLoginCount = 0, LockedUntil = NULL, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
        { hash: await hashPassword(temp), id: user.Id },
      );
      await revokeAllForUser(user.Id, 'password_reset');
      invalidateUser(user.Id);
      await audit(req, 'user.password_reset', { entityType: 'user', entityId: user.Id });
      res.json({ temporaryPassword: temp });
    });

  r.post('/:id/unlock', { summary: 'Clear a sign-in lockout', roles: CAN.administer, params: idParam }, async (req, res) => {
    await db.query('UPDATE iam.Users SET FailedLoginCount = 0, LockedUntil = NULL, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id', { id: req.valid.params.id });
    await audit(req, 'user.unlocked', { entityType: 'user', entityId: req.valid.params.id });
    res.status(204).end();
  });

  r.post('/:id/reset-mfa', { summary: 'Remove 2FA so the user can enrol again', roles: CAN.administer, params: idParam }, async (req, res) => {
    const id = req.valid.params.id;
    await db.query(
      `UPDATE iam.Users SET MfaEnabled = 0, MfaSecretEnc = NULL, MfaPendingSecretEnc = NULL, TokenVersion = TokenVersion + 1,
          UpdatedAt = SYSUTCDATETIME() WHERE Id = @id;
       DELETE FROM iam.MfaRecoveryCodes WHERE UserId = @id;`, { id });
    await revokeAllForUser(id, 'mfa_reset');
    invalidateUser(id);
    await audit(req, 'user.mfa_reset', { entityType: 'user', entityId: id });
    res.status(204).end();
  });

  r.get('/directory', { summary: 'Active users for assignment and @mentions' }, async (_req, res) => {
    const rows = await db.many('SELECT Id, FullName, Email, RoleId FROM iam.Users WHERE IsActive = 1 ORDER BY FullName');
    res.json({ data: rows.map((u) => ({ id: u.Id, fullName: u.FullName, email: u.Email, role: ROLE_NAMES[u.RoleId] })) });
  });

  return router;
}
