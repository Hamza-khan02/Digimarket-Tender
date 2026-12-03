/** Role-based access control vocabulary. */
export const ROLES = Object.freeze({ ADMIN: 'Admin', REVIEWER: 'Reviewer', VIEWER: 'Viewer' });
export const ROLE_IDS = Object.freeze({ Admin: 1, Reviewer: 2, Viewer: 3 });
export const ROLE_NAMES = Object.freeze({ 1: 'Admin', 2: 'Reviewer', 3: 'Viewer' });

/** Convenience groups used by route definitions. */
export const CAN = Object.freeze({
  read: [ROLES.ADMIN, ROLES.REVIEWER, ROLES.VIEWER],
  operate: [ROLES.ADMIN, ROLES.REVIEWER],
  administer: [ROLES.ADMIN],
});
