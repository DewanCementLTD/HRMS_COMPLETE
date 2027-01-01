import oracledb from 'oracledb';

import { getDirectConnection } from '../config/database.js';
import { ACTIONS, ACTION_NAMES, actionsOfRow, loadAccess, loadCatalog, missingRights, permKey } from './access.service.js';

/**
 * HRMS Admin → access management (roles, user access, effective access,
 * history, mobile market-entry switch). Used from the /admin panel; the
 * caller ("actor") is the signed-in SEC_USERNAME account.
 *
 * Rules enforced here, not only in the screens:
 *  - an actor can only give rights they hold themselves (in those companies);
 *  - an actor cannot change their own roles or rights, nor raise a role they hold;
 *  - the last active full admin cannot be removed or deactivated;
 *  - every change is written to SEC_UPD_DEL_LOG (append-only) in the same
 *    transaction as the change itself.
 */

const OBJ = { outFormat: 4002 };
const norm = (v) => String(v ?? '').trim();
const up = (v) => norm(v).toUpperCase();
const fail = (message, code = 400) => ({ status: 'error', code, message });

// ── History ──────────────────────────────────────────────────────────

/** One SEC_UPD_DEL_LOG row (an access change unless `table` says otherwise). Not committed here: it rides the caller's transaction. */
export const writeAudit = (connection, { table = 'RBAC', actor, target, type, oldValue = null, newValue = null, ip = null }) =>
  connection.execute(
    `INSERT INTO SEC_UPD_DEL_LOG (TABLE_NAME, PRIMARY_KEY_VALUE, USRID, FROM_TOOL, USER_IP, TRAN_TIME, TRAN_TYPE, OLD_VALUE, NEW_VALUE)
     VALUES (:tbl, :target, :actor, 'HRMS_WEB_ADMIN', :ip, SYSDATE, :type, :oldv, :newv)`,
    {
      tbl: table, target: norm(target).slice(0, 100), actor: up(actor).slice(0, 30), ip: ip ? norm(ip).slice(0, 30) : null,
      type: (table === 'RBAC' ? `RBAC_${type}` : type).slice(0, 100),
      oldv: oldValue == null ? null : JSON.stringify(oldValue).slice(0, 4000),
      newv: newValue == null ? null : JSON.stringify(newValue).slice(0, 4000),
    },
  );

/** Audit outside any other change (e.g. after an /admin account edit). */
export const auditStandalone = async (entry) => {
  let connection;
  try {
    connection = await getDirectConnection();
    await writeAudit(connection, entry);
    await connection.commit();
  } finally {
    await connection?.close();
  }
};

export const listHistory = async ({ target = '', from = null, to = null, limit = 100, offset = 0 }) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const binds = { lim: Math.min(Number(limit) || 100, 500), off: Math.max(Number(offset) || 0, 0) };
    let where = `TABLE_NAME = 'RBAC'`;
    if (norm(target)) { where += ` AND PRIMARY_KEY_VALUE LIKE :t`; binds.t = `%${norm(target)}%`; }
    if (from) { where += ` AND TRAN_TIME >= TO_DATE(:f, 'YYYY-MM-DD')`; binds.f = from; }
    if (to) { where += ` AND TRAN_TIME < TO_DATE(:tt, 'YYYY-MM-DD') + 1`; binds.tt = to; }
    const r = await connection.execute(
      `SELECT PRIMARY_KEY_VALUE, USRID, USER_IP, TRAN_TIME, TRAN_TYPE, OLD_VALUE, NEW_VALUE
         FROM SEC_UPD_DEL_LOG WHERE ${where}
        ORDER BY TRAN_TIME DESC OFFSET :off ROWS FETCH NEXT :lim ROWS ONLY`, binds, OBJ);
    return (r.rows ?? []).map((row) => ({
      target: norm(row.PRIMARY_KEY_VALUE), by: norm(row.USRID), ip: norm(row.USER_IP),
      at: row.TRAN_TIME, type: norm(row.TRAN_TYPE).replace(/^RBAC_/, ''),
      old_value: row.OLD_VALUE, new_value: row.NEW_VALUE,
    }));
  } finally {
    await connection?.close();
  }
};

// ── Validation helpers (pure) ────────────────────────────────────────

/**
 * Keep only real screens and the actions each supports; drop empty rows.
 * Returns { perms, errors }.
 */
export const cleanPerms = (catalog, perms) => {
  const screens = new Map(catalog.screens.map((s) => [permKey(s.systm, s.modul), s]));
  const out = [];
  const errors = [];
  for (const p of perms ?? []) {
    const s = screens.get(permKey(p.systm, p.modul));
    if (!s) { errors.push(`Unknown screen ${permKey(p.systm, p.modul)}`); continue; }
    const actions = [...new Set((p.actions ?? []).map(norm))];
    const bad = actions.filter((a) => !s.actions.includes(a));
    if (bad.length) errors.push(`${s.name}: ${bad.join(', ')} not available`);
    const ok = actions.filter((a) => s.actions.includes(a));
    if (ok.length) out.push({ ...p, systm: s.systm, modul: s.modul, actions: ok });
  }
  return { perms: out, errors };
};

const flagBinds = (actions) =>
  Object.fromEntries(ACTION_NAMES.map((a) => [`f_${ACTIONS[a]}`, actions.includes(a) ? 'Y' : null]));

// ── Full-admin guard ────────────────────────────────────────────────

/** Active full admins (enabled account, active employee, active full role), optionally ignoring a user or role. */
const activeFullAdmins = async (connection, { exceptUsrid = null, exceptRoleId = null } = {}) => {
  const r = await connection.execute(
    `SELECT DISTINCT UPPER(TRIM(ur.USRID)) AS USRID
       FROM SEC_USERROLE ur
       JOIN SEC_ROLE r ON r.ROLE_ID = ur.ROLE_ID AND r.IS_FULL = 'Y' AND r.STATS = 'E'
       JOIN SEC_USERNAME u ON UPPER(TRIM(u.USRID)) = UPPER(TRIM(ur.USRID)) AND NVL(u.STATS, 'D') = 'E'
      WHERE (u.ECODE IS NULL OR EXISTS (SELECT 1 FROM HR_EMP_MASTER h
                                         WHERE h.EMPCODE = u.ECODE AND NVL(h.STATUS, 'A') = 'A'))
        AND (:xu IS NULL OR UPPER(TRIM(ur.USRID)) <> :xu)
        AND (:xr IS NULL OR ur.ROLE_ID <> :xr)`,
    { xu: exceptUsrid ? up(exceptUsrid) : null, xr: exceptRoleId ?? null }, OBJ);
  return (r.rows ?? []).map((x) => x.USRID);
};

/** Refuse disabling an account when it is the last active full admin (used by /admin status). */
export const canDisableAccount = async (usrid) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const all = await activeFullAdmins(connection);
    if (!all.includes(up(usrid))) return { ok: true };
    const rest = await activeFullAdmins(connection, { exceptUsrid: usrid });
    return rest.length ? { ok: true } : { ok: false, message: 'This is the last active full admin and cannot be disabled' };
  } finally {
    await connection?.close();
  }
};

// ── Reads ────────────────────────────────────────────────────────────

export const getCatalog = async () => {
  let connection;
  try {
    connection = await getDirectConnection();
    return await loadCatalog(connection);
  } finally {
    await connection?.close();
  }
};

const readRoles = async (connection) => {
  const [roles, perms] = await Promise.all([
    connection.execute(
      `SELECT r.ROLE_ID, r.ROLE_NAME, r.DESCR, r.IS_FULL, r.STATS,
              (SELECT COUNT(DISTINCT USRID) FROM SEC_USERROLE ur WHERE ur.ROLE_ID = r.ROLE_ID) AS MEMBERS
         FROM SEC_ROLE r ORDER BY r.ROLE_NAME`, {}, OBJ),
    connection.execute(`SELECT * FROM SEC_ROLEPERM ORDER BY SYSTM, MODUL`, {}, OBJ),
  ]);
  return (roles.rows ?? []).map((r) => ({
    role_id: r.ROLE_ID, name: norm(r.ROLE_NAME), descr: norm(r.DESCR),
    is_full: up(r.IS_FULL) === 'Y', active: up(r.STATS) === 'E', members: Number(r.MEMBERS ?? 0),
    perms: (perms.rows ?? []).filter((p) => p.ROLE_ID === r.ROLE_ID)
      .map((p) => ({ systm: up(p.SYSTM), modul: up(p.MODUL), actions: actionsOfRow(p) })),
  }));
};

export const listRoles = async () => {
  let connection;
  try {
    connection = await getDirectConnection();
    return await readRoles(connection);
  } finally {
    await connection?.close();
  }
};

const readUserAccess = async (connection, usrid) => {
  const u = up(usrid);
  const user = (await connection.execute(
    `SELECT USRID, DESCR, STATS, ECODE FROM SEC_USERNAME WHERE UPPER(TRIM(USRID)) = :u`, { u }, OBJ)).rows?.[0];
  if (!user) return null;
  const [companies, roles, perms] = await Promise.all([
    connection.execute(`SELECT TO_CHAR(COMPC) AS COMPC FROM SEC_USERCMPN WHERE UPPER(TRIM(USRID)) = :u ORDER BY 1`, { u }, OBJ),
    connection.execute(`SELECT ROLE_ID, COMPC FROM SEC_USERROLE WHERE UPPER(TRIM(USRID)) = :u ORDER BY ROLE_ID, COMPC`, { u }, OBJ),
    connection.execute(
      `SELECT p.* FROM SEC_USERPERM p
        WHERE UPPER(TRIM(p.USRID)) = :u
          AND EXISTS (SELECT 1 FROM SEC_MODULE_S m WHERE m.SYSTM = p.SYSTM AND m.MODUL = p.MODUL AND m.EXTNS = 'WEB')
        ORDER BY p.SYSTM, p.MODUL, p.COMPC`, { u }, OBJ),
  ]);
  const byRole = new Map();
  for (const r of roles.rows ?? []) {
    if (!byRole.has(r.ROLE_ID)) byRole.set(r.ROLE_ID, []);
    byRole.get(r.ROLE_ID).push(norm(r.COMPC));
  }
  return {
    usrid: u, name: norm(user.DESCR), enabled: up(user.STATS) === 'E', ecode: norm(user.ECODE),
    companies: (companies.rows ?? []).map((r) => norm(r.COMPC)),
    roles: [...byRole].map(([role_id, comps]) => ({ role_id, companies: comps })),
    perms: (perms.rows ?? []).map((p) => ({
      systm: up(p.SYSTM), modul: up(p.MODUL), compc: norm(p.COMPC),
      type: up(p.PTYPE) === 'B' ? 'B' : 'G', actions: actionsOfRow(p),
    })),
  };
};

export const getUserAccess = async (usrid) => {
  let connection;
  try {
    connection = await getDirectConnection();
    return await readUserAccess(connection, usrid);
  } finally {
    await connection?.close();
  }
};

export const getEffectiveAccess = async (usrid) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const user = await readUserAccess(connection, usrid);
    if (!user) return null;
    const access = await loadAccess(connection, usrid);
    return { usrid: access.usrid, name: user.name, active: access.active, full: access.full, entries: access.entries() };
  } finally {
    await connection?.close();
  }
};

// ── Writes ───────────────────────────────────────────────────────────

const withTx = async (fn) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const result = await fn(connection);
    if (result?.status === 'error') await connection.rollback();
    else await connection.commit();
    return result;
  } catch (e) {
    try { await connection?.rollback(); } catch { /* ignore */ }
    if (/SEC_ROLE_NAME_UQ/.test(e.message)) return fail('A role with this name already exists');
    throw e;
  } finally {
    await connection?.close();
  }
};

/** Create (no role_id) or edit a role. copy_from copies another role's rights. */
export const saveRole = (actor, { role_id = null, name, descr = '', perms = [], copy_from = null }, ip = null) =>
  withTx(async (connection) => {
    const actorAccess = await loadAccess(connection, actor);
    const catalog = await loadCatalog(connection);
    const roles = await readRoles(connection);
    const existing = role_id != null ? roles.find((r) => r.role_id === Number(role_id)) : null;
    if (role_id != null && !existing) return fail('No such role', 404);
    if (existing?.is_full && !actorAccess.full) return fail('Only a full admin can change the full admin role', 403);

    let wanted = perms;
    if (copy_from != null) {
      const src = roles.find((r) => r.role_id === Number(copy_from));
      if (!src) return fail('Role to copy not found', 404);
      if (src.is_full) return fail('The full admin role cannot be copied');
      wanted = src.perms;
    }
    const { perms: clean, errors } = cleanPerms(catalog, wanted);
    if (errors.length) return fail(errors.join('; '));

    const missing = missingRights(actorAccess, clean);
    if (missing.length) return fail(`You cannot give rights you do not have: ${missing.join(', ')}`, 403);

    // Raising a role you hold would raise your own rights.
    if (existing && !actorAccess.full) {
      const holds = (await connection.execute(
        `SELECT COUNT(*) AS N FROM SEC_USERROLE WHERE ROLE_ID = :r AND UPPER(TRIM(USRID)) = :u`,
        { r: existing.role_id, u: up(actor) }, OBJ)).rows?.[0]?.N;
      if (Number(holds) > 0) return fail('You cannot change a role you hold yourself', 403);
    }

    let id = existing?.role_id;
    if (existing) {
      await connection.execute(`UPDATE SEC_ROLE SET ROLE_NAME = :n, DESCR = :d WHERE ROLE_ID = :r`,
        { n: norm(name).slice(0, 60), d: norm(descr).slice(0, 200) || null, r: id });
    } else {
      const res = await connection.execute(
        `INSERT INTO SEC_ROLE (ROLE_NAME, DESCR, CREATED_BY) VALUES (:n, :d, :actor_id) RETURNING ROLE_ID INTO :id`,
        { n: norm(name).slice(0, 60), d: norm(descr).slice(0, 200) || null, actor_id: up(actor), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
      id = res.outBinds.id[0];
    }
    if (!existing?.is_full) {
      await connection.execute(`DELETE FROM SEC_ROLEPERM WHERE ROLE_ID = :r`, { r: id });
      for (const p of clean) {
        await connection.execute(
          `INSERT INTO SEC_ROLEPERM (ROLE_ID, SYSTM, MODUL, INSRT, QUERY, UPDAT, DELET, PRINT, APPRV)
           VALUES (:r, :s, :m, :f_INSRT, :f_QUERY, :f_UPDAT, :f_DELET, :f_PRINT, :f_APPRV)`,
          { r: id, s: p.systm, m: p.modul, ...flagBinds(p.actions) });
      }
    }
    await writeAudit(connection, {
      actor, ip, target: `role:${id}`, type: existing ? 'ROLE_UPDATE' : 'ROLE_CREATE',
      oldValue: existing ? { name: existing.name, descr: existing.descr, perms: existing.perms } : null,
      newValue: { name: norm(name), descr: norm(descr), perms: clean.map(({ systm, modul, actions }) => ({ systm, modul, actions })) },
    });
    return { status: 'success', role_id: id };
  });

export const setRoleActive = (actor, roleId, active, ip = null) =>
  withTx(async (connection) => {
    const actorAccess = await loadAccess(connection, actor);
    const role = (await readRoles(connection)).find((r) => r.role_id === Number(roleId));
    if (!role) return fail('No such role', 404);
    if (role.active === active) return { status: 'success' };
    if (role.is_full && !actorAccess.full) return fail('Only a full admin can change the full admin role', 403);
    if (!active && role.is_full && !(await activeFullAdmins(connection, { exceptRoleId: role.role_id })).length) {
      return fail('This would leave no active full admin', 409);
    }
    if (active && !actorAccess.full) {
      const missing = missingRights(actorAccess, role.perms);
      if (missing.length) return fail(`You cannot activate rights you do not have: ${missing.join(', ')}`, 403);
      const holds = (await connection.execute(
        `SELECT COUNT(*) AS N FROM SEC_USERROLE WHERE ROLE_ID = :r AND UPPER(TRIM(USRID)) = :u`,
        { r: role.role_id, u: up(actor) }, OBJ)).rows?.[0]?.N;
      if (Number(holds) > 0) return fail('You cannot reactivate a role you hold yourself', 403);
    }
    await connection.execute(`UPDATE SEC_ROLE SET STATS = :s WHERE ROLE_ID = :r`, { s: active ? 'E' : 'D', r: role.role_id });
    await writeAudit(connection, {
      actor, ip, target: `role:${role.role_id}`, type: active ? 'ROLE_ACTIVATE' : 'ROLE_DEACTIVATE',
      oldValue: { active: role.active }, newValue: { active },
    });
    return { status: 'success' };
  });

/** Replace a user's role assignments: [{ role_id, companies: ['1','2'] | ['*'] }]. */
export const setUserRoles = (actor, usrid, assignments, ip = null) =>
  withTx(async (connection) => {
    if (up(actor) === up(usrid)) return fail('You cannot change your own access', 403);
    const before = await readUserAccess(connection, usrid);
    if (!before) return fail('No such user', 404);
    const actorAccess = await loadAccess(connection, actor);
    const roles = await readRoles(connection);

    const wanted = [];
    for (const a of assignments ?? []) {
      const role = roles.find((r) => r.role_id === Number(a.role_id));
      if (!role) return fail(`No such role ${a.role_id}`, 404);
      const comps = [...new Set((a.companies ?? []).map(norm).filter(Boolean))];
      if (!comps.length) return fail(`Pick at least one company for ${role.name}`);
      const bad = comps.filter((c) => c !== '*' && !before.companies.includes(c));
      if (bad.length) return fail(`${role.name}: company ${bad.join(', ')} is not assigned to this user`);
      wanted.push({ role, comps });
    }

    const had = new Set(before.roles.flatMap((r) => r.companies.map((c) => `${r.role_id}|${c}`)));
    for (const { role, comps } of wanted) {
      const added = comps.filter((c) => !had.has(`${role.role_id}|${c}`));
      if (!added.length) continue;
      if (role.is_full && !actorAccess.full) return fail('Only a full admin can give the full admin role', 403);
      const missing = missingRights(actorAccess, role.perms, added);
      if (missing.length) return fail(`You cannot give rights you do not have (${role.name}): ${missing.join(', ')}`, 403);
    }

    const keepsFull = wanted.some((w) => w.role.is_full && w.role.active);
    const hadFull = before.roles.some((r) => roles.find((x) => x.role_id === r.role_id)?.is_full);
    if (hadFull && !keepsFull && !(await activeFullAdmins(connection, { exceptUsrid: usrid })).length) {
      return fail('This is the last active full admin; the full admin role cannot be removed', 409);
    }

    await connection.execute(`DELETE FROM SEC_USERROLE WHERE UPPER(TRIM(USRID)) = :u`, { u: up(usrid) });
    for (const { role, comps } of wanted) {
      for (const c of comps) {
        await connection.execute(
          `INSERT INTO SEC_USERROLE (USRID, ROLE_ID, COMPC, GRANTED_BY) VALUES (:u, :r, :c, :actor_id)`,
          { u: before.usrid, r: role.role_id, c, actor_id: up(actor) });
      }
    }
    await writeAudit(connection, {
      actor, ip, target: `user:${before.usrid}`, type: 'USER_ROLES',
      oldValue: before.roles, newValue: wanted.map((w) => ({ role_id: w.role.role_id, role: w.role.name, companies: w.comps })),
    });
    return { status: 'success' };
  });

/** Replace a user's own grants / blocks: [{ systm, modul, compc ('*' = all), type 'G'|'B', actions }]. */
export const setUserPerms = (actor, usrid, items, ip = null) =>
  withTx(async (connection) => {
    if (up(actor) === up(usrid)) return fail('You cannot change your own access', 403);
    const before = await readUserAccess(connection, usrid);
    if (!before) return fail('No such user', 404);
    const actorAccess = await loadAccess(connection, actor);
    const catalog = await loadCatalog(connection);
    const { perms: clean, errors } = cleanPerms(catalog, items);
    if (errors.length) return fail(errors.join('; '));

    const seen = new Set();
    for (const p of clean) {
      p.compc = norm(p.compc) || '*';
      p.type = p.type === 'B' ? 'B' : 'G';
      if (p.compc !== '*' && !before.companies.includes(p.compc)) {
        return fail(`Company ${p.compc} is not assigned to this user`);
      }
      const k = `${permKey(p.systm, p.modul)}|${p.compc}|${p.type}`;
      if (seen.has(k)) return fail(`Duplicate row for ${k}`);
      seen.add(k);
      // Grant or block, you can only act on rights you hold.
      const missing = missingRights(actorAccess, [p], [p.compc]);
      if (missing.length) return fail(`You cannot give or block rights you do not have: ${missing.join(', ')}`, 403);
    }

    await connection.execute(
      `DELETE FROM SEC_USERPERM p
        WHERE UPPER(TRIM(p.USRID)) = :u
          AND EXISTS (SELECT 1 FROM SEC_MODULE_S m WHERE m.SYSTM = p.SYSTM AND m.MODUL = p.MODUL AND m.EXTNS = 'WEB')`,
      { u: before.usrid });
    for (const p of clean) {
      await connection.execute(
        `INSERT INTO SEC_USERPERM (COMPC, USRID, SYSTM, MODUL, EXTNS, PDATE, STATS, PTYPE, INSRT, QUERY, UPDAT, DELET, PRINT, APPRV)
         VALUES (:c, :u, :s, :m, 'WEB', SYSDATE, 'E', :t, :f_INSRT, :f_QUERY, :f_UPDAT, :f_DELET, :f_PRINT, :f_APPRV)`,
        { c: p.compc, u: before.usrid, s: p.systm, m: p.modul, t: p.type, ...flagBinds(p.actions) });
    }
    await writeAudit(connection, {
      actor, ip, target: `user:${before.usrid}`, type: 'USER_PERMS',
      oldValue: before.perms, newValue: clean.map(({ systm, modul, compc, type, actions }) => ({ systm, modul, compc, type, actions })),
    });
    return { status: 'success' };
  });

// ── Mobile market-data entry switch (HR_EMP_MASTER.MARKET_ENTRY) ────────

export const searchEmployees = async (q) => {
  const term = norm(q);
  if (term.length < 2) return [];
  let connection;
  try {
    connection = await getDirectConnection();
    const r = await connection.execute(
      `SELECT h.EMPCODE, h.NAME, h.UNIT_ID, h."ATDTCARD#" AS CARD, NVL(h.MARKET_ENTRY, 'N') AS MARKET_ENTRY,
              (SELECT MIN(u.USRID) FROM SEC_USERNAME u WHERE u.ECODE = h.EMPCODE) AS USRID
         FROM HR_EMP_MASTER h
        WHERE NVL(h.STATUS, 'A') = 'A'
          AND (UPPER(h.NAME) LIKE :q OR h.EMPCODE LIKE :q2 OR h."ATDTCARD#" LIKE :q2)
        ORDER BY h.NAME FETCH FIRST 30 ROWS ONLY`,
      { q: `%${term.toUpperCase()}%`, q2: `${term}%` }, OBJ);
    return (r.rows ?? []).map((row) => ({
      empcode: norm(row.EMPCODE), name: norm(row.NAME), compc: norm(row.UNIT_ID), card: norm(row.CARD),
      market_entry: up(row.MARKET_ENTRY) === 'Y', usrid: norm(row.USRID) || null,
    }));
  } finally {
    await connection?.close();
  }
};

export const setMarketEntry = (actor, empcode, enabled, ip = null) =>
  withTx(async (connection) => {
    const e = norm(empcode);
    const before = (await connection.execute(
      `SELECT NVL(MAX(MARKET_ENTRY), 'N') AS V, COUNT(*) AS N FROM HR_EMP_MASTER WHERE EMPCODE = :e`, { e }, OBJ)).rows?.[0];
    if (!Number(before?.N)) return fail('No such employee', 404);
    await connection.execute(`UPDATE HR_EMP_MASTER SET MARKET_ENTRY = :v WHERE EMPCODE = :e`, { v: enabled ? 'Y' : 'N', e });
    await writeAudit(connection, {
      actor, ip, target: `emp:${e}`, type: 'MARKET_ENTRY',
      oldValue: { market_entry: up(before.V) === 'Y' }, newValue: { market_entry: !!enabled },
    });
    return { status: 'success' };
  });
