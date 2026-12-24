import { RBAC_ENABLED } from '../config/tenant.js';
import { verifyEmployeeToken } from '../services/employeeSession.service.js';
import { accessForCard } from '../services/access.service.js';
import { sessionTokenFrom } from './hrAdmin.middleware.js';

export const NO_ACCESS = { code: 'NO_ACCESS', message: 'You do not have access to this' };

/** RBAC routes exist only where RBAC_ENABLED (YDC); elsewhere they are a plain 404. */
export const requireRbac = (req, res, next) =>
  RBAC_ENABLED ? next() : res.status(404).json({ detail: 'Not found' });

/**
 * Gate for a web screen/action, e.g. requirePermission('MD', 'MD_DAILY_RPT', 'export').
 * The person comes from the signed session token, never from a request value.
 * Rights are read on every request, so a removed right stops the next call.
 * The access object is left in res.locals.access for company checks:
 * res.locals.access.can(systm, modul, action, compc) / companiesFor(...).
 */
export const requirePermission = (systm, modul, action) => requireAnyPermission(systm, [modul], action);

/** Same gate, passing when the user has the action on any one of these screens. */
export const requireAnyPermission = (systm, moduls, action) => async (req, res, next) => {
  if (!RBAC_ENABLED) return res.status(404).json({ detail: 'Not found' });
  const session = verifyEmployeeToken(sessionTokenFrom(req));
  if (!session) {
    return res.status(401).json({ detail: { code: 'SESSION_REQUIRED', message: 'Sign in again to continue' } });
  }
  try {
    const access = await accessForCard(session.card_no);
    if (!moduls.some((m) => access.can(systm, m, action))) return res.status(403).json({ detail: NO_ACCESS });
    res.locals.access = access;
    next();
  } catch (err) {
    next(err);
  }
};
