import { getDirectConnection } from '../config/database.js';
import { lookupAdminIdentity, lookupSecUserId } from './adminRights.service.js';

/**
 * Role-based access control (YDC, RBAC_ENABLED). Schema: sql/2026-12-23_rbac.sql.
 *
 *   module = SEC_SYSTEM_S.SYSTM, screen = SEC_MODULE_S.MODUL (EXTNS 'WEB'),
 *   action = one of the flag columns below.
 *
 * A user's rights = the roles they hold (SEC_USERROLE, per company) plus their
 * own SEC_USERPERM grants, minus their SEC_USERPERM blocks (a block always
 * wins), limited to their companies (SEC_USERCMPN). A role with IS_FULL='Y'
 * has everything everywhere. A disabled account or a Left employee has nothing.
 *
 * Rights are read from the database on every request (no cache), so a change
 * applies on the user's next request without a new login.
 */

export const ACTIONS = Object.freeze({
  view: 'QUERY', add: 'INSRT', edit: 'UPDAT', delete: 'DELET', export: 'PRINT', approve: 'APPRV',
});
export const ACTION_NAMES = Object.freeze(Object.keys(ACTIONS));

const OBJ = { outFormat: 4002 };
const norm = (v) => String(v ?? '').trim();
const up = (v) => norm(v).toUpperCase();
export const permKey = (systm, modul) => `${up(systm)}.${up(modul)}`;

/** Action names whose column holds 'Y' in a SEC_USERPERM / SEC_ROLEPERM / SEC_MODULE_S row. */
export const actionsOfRow = (row) => ACTION_NAMES.filter((a) => up(row[ACTIONS[a]]) === 'Y');

/**
 * Pure core: combine what was read from the database into an access object.
 *
 * @param {object} p
 * @param {string}   p.usrid
 * @param {boolean}  p.active         account enabled and employee not Left
 * @param {string[]} p.userCompanies  SEC_USERCMPN
 * @param {string[]} p.allCompanies   every company (used for a full admin)
 * @param {{role_id, name, is_full, active, compc}[]} p.roles   assignments
 * @param {{role_id, systm, modul, actions: string[]}[]} p.rolePerms
 * @param {{compc, systm, modul, type: 'G'|'B', actions: string[]}[]} p.userPerms
 */
export const buildAccess = ({
  usrid = '', active = false, userCompanies = [], allCompanies = [],
  roles = [], rolePerms = [], userPerms = [],
}) => {
  const mine = new Set(userCompanies.map(norm).filter(Boolean));
  const activeRoles = roles.filter((r) => r.active);
  const full = active && activeRoles.some((r) => r.is_full);

  // '*' = all of the user's companies; anything outside them is ignored.
  const expand = (compc) => (norm(compc) === '*' ? [...mine] : mine.has(norm(compc)) ? [norm(compc)] : []);

  // grants: key -> action -> compc -> Set(source)
  const grants = new Map();
  const addGrant = (systm, modul, action, compc, source) => {
    const k = permKey(systm, modul);
    if (!grants.has(k)) grants.set(k, new Map());
    const byAction = grants.get(k);
    if (!byAction.has(action)) byAction.set(action, new Map());
    const byCompany = byAction.get(action);
    if (!byCompany.has(compc)) byCompany.set(compc, new Set());
    byCompany.get(compc).add(source);
  };

  const permsByRole = new Map();
  for (const p of rolePerms) {
    if (!permsByRole.has(p.role_id)) permsByRole.set(p.role_id, []);
    permsByRole.get(p.role_id).push(p);
  }
  for (const r of activeRoles) {
    for (const p of permsByRole.get(r.role_id) ?? []) {
      for (const compc of expand(r.compc)) {
        for (const a of p.actions) addGrant(p.systm, p.modul, a, compc, `role: ${r.name}`);
      }
    }
  }

  // blocks: key -> action -> Set(compc | '*')
  const blocks = new Map();
  for (const p of userPerms) {
    if (p.type === 'B') {
      const k = permKey(p.systm, p.modul);
      if (!blocks.has(k)) blocks.set(k, new Map());
      for (const a of p.actions) {
        if (!blocks.get(k).has(a)) blocks.get(k).set(a, new Set());
        blocks.get(k).get(a).add(norm(p.compc));
      }
    } else {
      for (const compc of expand(p.compc)) {
        for (const a of p.actions) addGrant(p.systm, p.modul, a, compc, 'user grant');
      }
    }
  }

  const isBlocked = (k, action, compc) => {
    const set = blocks.get(k)?.get(action);
    return !!set && (set.has('*') || set.has(norm(compc)));
  };

  /** Companies where the user may do this action on this screen. */
  const companiesFor = (systm, modul, action) => {
    if (!active) return [];
    const k = permKey(systm, modul);
    const pool = full ? allCompanies.map(norm) : [...(grants.get(k)?.get(action)?.keys() ?? [])];
    return pool.filter((c) => !isBlocked(k, action, c));
  };

  /** May the user do this? With compc: in that company. Without: in any company. */
  const can = (systm, modul, action, compc) => {
    const list = companiesFor(systm, modul, action);
    return compc == null || compc === '' ? list.length > 0 : list.includes(norm(compc));
  };

  /** One row per screen/action/company, with where it comes from (for "Effective access"). */
  const entries = () => {
    const out = [];
    for (const [k, byAction] of grants) {
      const [systm, modul] = k.split('.');
      for (const [action, byCompany] of byAction) {
        for (const [compc, sources] of byCompany) {
          out.push({ systm, modul, action, compc, sources: [...sources], blocked: isBlocked(k, action, compc) });
        }
      }
    }
    for (const [k, byAction] of blocks) {
      const [systm, modul] = k.split('.');
      for (const [action, set] of byAction) {
        for (const compc of set) {
          if (!out.some((e) => e.systm === systm && e.modul === modul && e.action === action && e.compc === compc)) {
            out.push({ systm, modul, action, compc, sources: [], blocked: true });
          }
        }
      }
    }
    return out.sort((a, b) => `${a.systm}${a.modul}${a.action}${a.compc}`.localeCompare(`${b.systm}${b.modul}${b.action}${b.compc}`));
  };

  /** Compact map for the web app's menus: "SYSTM.MODUL" -> [actions]. */
  const rightsMap = (screens = []) => {
    const out = {};
    const supported = new Map(screens.map((s) => [permKey(s.systm, s.modul), s.actions]));
    const keys = full ? [...supported.keys()] : [...grants.keys()];
    for (const k of keys) {
      const [systm, modul] = k.split('.');
      const acts = ACTION_NAMES.filter((a) => (!full || supported.get(k)?.includes(a)) && can(systm, modul, a));
      if (acts.length) out[k] = acts;
    }
    return out;
  };

  return { usrid: up(usrid), active, full, can, companiesFor, entries, rightsMap };
};

/** The rights that `access` lacks among the given perms ([{systm, modul, actions}]), for "cannot grant what you do not have". */
export const missingRights = (access, perms, companies = null) => {
  const missing = [];
  for (const p of perms) {
    for (const a of p.actions) {
      const ok = companies && companies.length
        ? companies.every((c) => (c === '*' ? access.can(p.systm, p.modul, a) : access.can(p.systm, p.modul, a, c)))
        : access.can(p.systm, p.modul, a);
      if (!ok) missing.push(`${permKey(p.systm, p.modul)}:${a}`);
    }
  }
  return missing;
};

// ── Database ──────────────────────────────────────────────────────────

/** Read everything buildAccess needs for one SEC_USERNAME account. */
export const loadAccess = async (connection, usrid) => {
  const u = up(usrid);
  if (!u) return buildAccess({});

  const userRow = (await connection.execute(
    `SELECT u.USRID,
            CASE WHEN NVL(u.STATS, 'D') = 'E'
                  AND (u.ECODE IS NULL OR EXISTS (
                       SELECT 1 FROM HR_EMP_MASTER h
                        WHERE h.EMPCODE = u.ECODE AND NVL(h.STATUS, 'A') = 'A'))
                 THEN 'Y' ELSE 'N' END AS ACTIVE
       FROM SEC_USERNAME u WHERE UPPER(TRIM(u.USRID)) = :u`,
    { u }, OBJ,
  )).rows?.[0];
  if (!userRow) return buildAccess({ usrid: u });

  const [companies, roles, rolePerms, userPerms] = await Promise.all([
    connection.execute(`SELECT TO_CHAR(COMPC) AS COMPC FROM SEC_USERCMPN WHERE UPPER(TRIM(USRID)) = :u`, { u }, OBJ),
    connection.execute(
      `SELECT ur.ROLE_ID, ur.COMPC, r.ROLE_NAME, r.IS_FULL, r.STATS
         FROM SEC_USERROLE ur JOIN SEC_ROLE r ON r.ROLE_ID = ur.ROLE_ID
        WHERE UPPER(TRIM(ur.USRID)) = :u`, { u }, OBJ),
    connection.execute(
      `SELECT p.* FROM SEC_ROLEPERM p
        WHERE p.ROLE_ID IN (SELECT ROLE_ID FROM SEC_USERROLE WHERE UPPER(TRIM(USRID)) = :u)`, { u }, OBJ),
    // Only web screens: the legacy Forms rows in the same table are ignored.
    connection.execute(
      `SELECT p.COMPC, p.SYSTM, p.MODUL, p.PTYPE, p.INSRT, p.QUERY, p.UPDAT, p.DELET, p.PRINT, p.APPRV
         FROM SEC_USERPERM p
        WHERE UPPER(TRIM(p.USRID)) = :u AND NVL(p.STATS, 'E') = 'E'
          AND EXISTS (SELECT 1 FROM SEC_MODULE_S m
                       WHERE m.SYSTM = p.SYSTM AND m.MODUL = p.MODUL AND m.EXTNS = 'WEB')`, { u }, OBJ),
  ]);

  const roleList = (roles.rows ?? []).map((r) => ({
    role_id: r.ROLE_ID, compc: norm(r.COMPC), name: norm(r.ROLE_NAME),
    is_full: up(r.IS_FULL) === 'Y', active: up(r.STATS) === 'E',
  }));
  const full = roleList.some((r) => r.active && r.is_full);
  const allCompanies = full
    ? ((await connection.execute(`SELECT TO_CHAR(COMPC) AS COMPC FROM COMPANY_INFO`, {}, OBJ)).rows ?? []).map((r) => norm(r.COMPC))
    : [];

  return buildAccess({
    usrid: u,
    active: userRow.ACTIVE === 'Y',
    userCompanies: (companies.rows ?? []).map((r) => norm(r.COMPC)),
    allCompanies,
    roles: roleList,
    rolePerms: (rolePerms.rows ?? []).map((r) => ({
      role_id: r.ROLE_ID, systm: up(r.SYSTM), modul: up(r.MODUL), actions: actionsOfRow(r),
    })),
    userPerms: (userPerms.rows ?? []).map((r) => ({
      compc: norm(r.COMPC), systm: up(r.SYSTM), modul: up(r.MODUL),
      type: up(r.PTYPE) === 'B' ? 'B' : 'G', actions: actionsOfRow(r),
    })),
  });
};

/**
 * SEC_USERNAME.USRID for an employee: ECODE first (the account made for this
 * employee), then mobile, the order requireHrAdmin checks in. Mobile first
 * would hand a person someone else's account when two share a mobile.
 */
export const secUsridFor = async (connection, mobile, empcode) => {
  if (norm(empcode)) {
    const r = await connection.execute(
      `SELECT USRID FROM SEC_USERNAME WHERE ECODE = :ec AND STATS = 'E' ORDER BY USRID FETCH FIRST 1 ROWS ONLY`,
      { ec: norm(empcode) }, OBJ);
    if (r.rows?.[0]?.USRID != null) return up(r.rows[0].USRID);
  }
  const usrid = await lookupSecUserId(connection, mobile, '');
  return usrid != null ? up(usrid) : null;
};

/** SEC_USERNAME.USRID of the person behind a card / mobile / empcode. */
export const usridForCard = async (connection, cardNo) => {
  const { mobile, empcode } = await lookupAdminIdentity(connection, norm(cardNo));
  return secUsridFor(connection, mobile, empcode);
};

/** Access of the person behind a card, opening and closing its own connection. */
export const accessForCard = async (cardNo) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const usrid = await usridForCard(connection, cardNo);
    return usrid ? await loadAccess(connection, usrid) : buildAccess({});
  } finally {
    await connection?.close();
  }
};

/** Every registered web screen with the actions it supports. */
export const loadCatalog = async (connection) => {
  const [systems, screens] = await Promise.all([
    connection.execute(
      `SELECT s.SYSTM, s.DESCR FROM SEC_SYSTEM_S s
        WHERE EXISTS (SELECT 1 FROM SEC_MODULE_S m WHERE m.SYSTM = s.SYSTM AND m.EXTNS = 'WEB')
        ORDER BY s.SYSTM`, {}, OBJ),
    connection.execute(
      `SELECT SYSTM, MODUL, DESCR, INSRT, QUERY, UPDAT, DELET, PRINT, APPRV FROM SEC_MODULE_S
        WHERE EXTNS = 'WEB' AND NVL(STATS, 'E') = 'E' ORDER BY SYSTM, MODUL`, {}, OBJ),
  ]);
  return {
    modules: (systems.rows ?? []).map((r) => ({ systm: up(r.SYSTM), name: norm(r.DESCR) })),
    screens: (screens.rows ?? []).map((r) => ({
      systm: up(r.SYSTM), modul: up(r.MODUL), name: norm(r.DESCR), actions: actionsOfRow(r),
    })),
  };
};
