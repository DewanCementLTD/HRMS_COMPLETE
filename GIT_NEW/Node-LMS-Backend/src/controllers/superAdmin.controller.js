import * as svc from '../services/superAdmin.service.js';
import { logger } from '../utils/logger.js';
import { RBAC_ENABLED } from '../config/tenant.js';
import { auditStandalone, canDisableAccount } from '../services/rbacAdmin.service.js';

// With RBAC (YDC) account / company / branch changes are access changes too,
// so they go to the same append-only history. A failed history write is
// logged, not fatal: the change itself has already been saved.
const audit = async (req, res, result, target, type, newValue) => {
  if (!RBAC_ENABLED || result?.status === 'error') return;
  try {
    await auditStandalone({ actor: res.locals.superAdmin, target, type, newValue, ip: req.ip });
  } catch (e) {
    logger.error(`[ADMIN] history write failed for ${type} ${target}: ${e.message}`);
  }
};

const send = (res, result) =>
  result.status === 'error'
    ? res.status(400).json({ detail: result.message })
    : res.json(result);

// POST /admin/login
export const login = async (req, res, next) => {
  try {
    const { usrid, password } = res.locals.validated.body;
    const result = await svc.authenticateSuperAdmin(usrid, password);
    if (result.status === 'error') {
      // Every failure reads the same from outside, so a wrong username and a
      // wrong password can't be told apart.
      logger.warn(`[ADMIN] failed sign-in for ${String(usrid).slice(0, 40)}`);
      return res.status(401).json({ detail: result.message });
    }
    logger.info(`[ADMIN] ${result.user.usrid} signed in`);
    res.json(result);
  } catch (err) { next(err); }
};

// GET /admin/me — lets the panel confirm a stored token is still good.
export const me = async (req, res) => {
  res.json({ status: 'success', usrid: res.locals.superAdmin });
};

// GET /admin/users
export const listUsers = async (req, res, next) => {
  try {
    res.json({ items: await svc.listHrUsers() });
  } catch (err) { next(err); }
};

// GET /admin/scope — companies + branches to assign from
export const scopeOptions = async (req, res, next) => {
  try {
    res.json(await svc.listScopeOptions());
  } catch (err) { next(err); }
};

// PUT /admin/users/:usrid/companies
export const setCompanies = async (req, res, next) => {
  try {
    const { usrid } = res.locals.validated.params;
    const { companies } = res.locals.validated.body;
    logger.info(`[ADMIN] ${res.locals.superAdmin} set companies for ${usrid}: ${companies.join(',') || '(none)'}`);
    const result = await svc.setUserCompanies(usrid, companies);
    await audit(req, res, result, `user:${String(usrid).toUpperCase()}`, 'USER_COMPANIES', { companies });
    send(res, result);
  } catch (err) { next(err); }
};

// PUT /admin/users/:usrid/branches
export const setBranches = async (req, res, next) => {
  try {
    const { usrid } = res.locals.validated.params;
    const { branches } = res.locals.validated.body;
    logger.info(`[ADMIN] ${res.locals.superAdmin} set branches for ${usrid}: ${branches.join(',') || '(none)'}`);
    const result = await svc.setUserBranches(usrid, branches);
    await audit(req, res, result, `user:${String(usrid).toUpperCase()}`, 'USER_BRANCHES', { branches });
    send(res, result);
  } catch (err) { next(err); }
};

// PUT /admin/users/:usrid/status
export const setStatus = async (req, res, next) => {
  try {
    const { usrid } = res.locals.validated.params;
    const { enabled } = res.locals.validated.body;
    // Locking yourself out of the panel you are standing in is never intended.
    if (!enabled && String(usrid).toUpperCase() === String(res.locals.superAdmin).toUpperCase()) {
      return res.status(400).json({ detail: 'You cannot disable your own account' });
    }
    if (!enabled && RBAC_ENABLED) {
      const check = await canDisableAccount(usrid);
      if (!check.ok) return res.status(409).json({ detail: check.message });
    }
    logger.info(`[ADMIN] ${res.locals.superAdmin} ${enabled ? 'enabled' : 'disabled'} ${usrid}`);
    const result = await svc.setUserStatus(usrid, enabled);
    await audit(req, res, result, `user:${String(usrid).toUpperCase()}`, 'USER_STATUS', { enabled });
    send(res, result);
  } catch (err) { next(err); }
};

// PUT /admin/users/:usrid/password
export const setPassword = async (req, res, next) => {
  try {
    const { usrid } = res.locals.validated.params;
    const { password } = res.locals.validated.body;
    logger.info(`[ADMIN] ${res.locals.superAdmin} reset the password for ${usrid}`);
    send(res, await svc.setUserPassword(usrid, password));
  } catch (err) { next(err); }
};

// POST /admin/users
export const createUser = async (req, res, next) => {
  try {
    const body = res.locals.validated.body;
    logger.info(`[ADMIN] ${res.locals.superAdmin} created HR user ${body.usrid}`);
    const result = await svc.createHrUser(body);
    const { password: _pw, ...safe } = body;
    await audit(req, res, result, `user:${String(body.usrid).toUpperCase()}`, 'USER_CREATE', safe);
    send(res, result);
  } catch (err) { next(err); }
};
