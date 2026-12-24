import { getDirectConnection } from '../config/database.js';
import { loadAccess } from '../services/access.service.js';
import * as svc from '../services/rbacAdmin.service.js';
import { NO_ACCESS } from '../middlewares/permission.middleware.js';

/**
 * /admin/rbac/* — behind requireSuperAdmin (panel sign-in) AND an HRMS Admin
 * right of the signed-in account, checked on every request.
 */
export const requireAdminRight = (modul, action) => async (req, res, next) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const access = await loadAccess(connection, res.locals.superAdmin);
    if (!access.can('HA', modul, action)) return res.status(403).json({ detail: NO_ACCESS });
    res.locals.actorAccess = access;
    next();
  } catch (err) {
    next(err);
  } finally {
    await connection?.close();
  }
};

const send = (res, result) =>
  result?.status === 'error' ? res.status(result.code ?? 400).json({ detail: result.message }) : res.json(result);

const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res, res.locals.validated ?? {}); } catch (err) { next(err); }
};

const actor = (res) => res.locals.superAdmin;

export const catalog = wrap(async (req, res) => res.json(await svc.getCatalog()));
export const roles = wrap(async (req, res) => res.json({ items: await svc.listRoles() }));

export const createRole = wrap(async (req, res, v) => send(res, await svc.saveRole(actor(res), v.body, req.ip)));
export const updateRole = wrap(async (req, res, v) =>
  send(res, await svc.saveRole(actor(res), { ...v.body, role_id: v.params.id }, req.ip)));
export const roleStatus = wrap(async (req, res, v) =>
  send(res, await svc.setRoleActive(actor(res), v.params.id, v.body.active, req.ip)));

export const userAccess = wrap(async (req, res, v) => {
  const result = await svc.getUserAccess(v.params.usrid);
  return result ? res.json(result) : res.status(404).json({ detail: 'No such user' });
});
export const userRoles = wrap(async (req, res, v) =>
  send(res, await svc.setUserRoles(actor(res), v.params.usrid, v.body.assignments, req.ip)));
export const userPerms = wrap(async (req, res, v) =>
  send(res, await svc.setUserPerms(actor(res), v.params.usrid, v.body.items, req.ip)));
export const effective = wrap(async (req, res, v) => {
  const result = await svc.getEffectiveAccess(v.params.usrid);
  return result ? res.json(result) : res.status(404).json({ detail: 'No such user' });
});

export const history = wrap(async (req, res, v) => res.json({ items: await svc.listHistory(v.query ?? {}) }));

export const employees = wrap(async (req, res, v) => res.json({ items: await svc.searchEmployees(v.query.q) }));
export const marketEntry = wrap(async (req, res, v) =>
  send(res, await svc.setMarketEntry(actor(res), v.params.empcode, v.body.enabled, req.ip)));
