import { getDirectConnection } from '../config/database.js';

import { logger } from '../utils/logger.js';
import { issueEmployeeToken, employeeSessionDays } from './employeeSession.service.js';
import { getWorkSchedule } from './workSchedule.service.js';
import { isActiveStatus, LEFT_EMPLOYEE_MESSAGE, activeFirstOrderSql } from '../utils/employeeStatus.js';
import { branchNameSql } from '../utils/branchName.js';
import { ydcEmpcdExpression } from '../utils/employeeSchema.js';
import { MOBILE_EMP_CODE } from '../config/tenant.js';
import { photoAbsFromStoredPath, profilePictureUrl } from './documents.service.js';
const OBJ = { outFormat: 4002 };
// A rehired person has an old Left record and a new active one with the same
// mobile / card. Every lookup below takes the first row, so it must be the
// active one.
const ACTIVE_FIRST = activeFirstOrderSql('h');
const ACTIVE_FIRST_E = activeFirstOrderSql('e');

// ---------------------------------------------------------------------------
// Password helpers
// ---------------------------------------------------------------------------

// Decode SEC_USERNAME.PASWD without calling datacrypt.decryptdata.
// Passwords are stored as RAWTOHEX(plaintext) + RAWTOHEX(chr(0)) + binary_suffix.
// Hex-decode the leading valid-hex chars up to the first null byte.
// Mirrors `_decode_sec_paswd` in the FastAPI LMS-Backend (repositories/user_repository.py).
const decodeSecPaswd = (rawPaswd) => {
  if (!rawPaswd) return null;
  const s = String(rawPaswd);
  let hexPart = '';
  for (const c of s) {
    if (/^[0-9a-fA-F]$/.test(c)) hexPart += c;
    else break;
  }
  if (!hexPart || hexPart.length % 2 !== 0) return null;
  try {
    const buf = Buffer.from(hexPart, 'hex');
    const nullIdx = buf.indexOf(0);
    return (nullIdx >= 0 ? buf.subarray(0, nullIdx) : buf).toString('latin1');
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// Employee flags overlay — mirrors `get_employee_flags` in the FastAPI
// LMS-Backend (core/dependencies.py). face_registered is intentionally always
// "N" here (matches FastAPI's hardcoded value on every fallback path).
// ---------------------------------------------------------------------------

const getEmployeeFlags = async (card_no) => {
  const DEFAULT_FLAGS = { emp_name: '', face_registered: 'N', hr_admin: 'N', empcode: '' };
  let connection;
  try {
    connection = await getDirectConnection();

    // Attempt 1: EMPLOYEE + HR_EMP_MASTER via EMP_NO join
    try {
      const r = await connection.execute(
        `SELECT e.name AS "emp_name", NVL(e.HR_ADMIN, 'N') AS "hr_admin", e.old_empcode AS "empcode"
         FROM hr_emp_master e
         WHERE e.old_empcode = :card
         ORDER BY ${ACTIVE_FIRST_E}`,
        { card: card_no },
        OBJ
      );
      const row = r.rows?.[0];
      if (row) {
        return {
          emp_name: row.emp_name || '',
          face_registered: 'N',
          hr_admin: row.hr_admin || 'N',
          empcode: row.empcode || '',
        };
      }
    } catch (e1) {
      const msg = String(e1.message ?? e1);
      logger.info(`[get_employee_flags] Attempt 1 failed: ${msg}`);
      if (!msg.includes('ORA-00904') && !msg.includes('ORA-00942')) throw e1;
    }

    // Attempt 3: HR_EMP_MASTER only (via ATDTCARD# or EMPCODE)
    try {
      const r = await connection.execute(
        `SELECT h.NAME AS "name", h.EMPCODE AS "empcode" FROM HR_EMP_MASTER h
        WHERE h."ATDTCARD#" = :card OR h.old_EMPCODE = :card
        ORDER BY ${ACTIVE_FIRST}`,
        { card: card_no },
        OBJ
      );
      const row = r.rows?.[0];
      if (row) {
        return { emp_name: row.name || '', face_registered: 'N', hr_admin: 'N', empcode: row.empcode || '' };
      }
    } catch (e3) {
      logger.info(`[get_employee_flags] Attempt 3 (HR_EMP_MASTER direct) failed: ${e3.message ?? e3}`);
    }

    // Attempt 4: EMPLOYEE only
    try {
      const r = await connection.execute(
        `SELECT EMP_NAME AS "emp_name" FROM EMPLOYEE WHERE TO_CHAR(CARD_NO) = :card`,
        { card: card_no },
        OBJ
      );
      const row = r.rows?.[0];
      if (!row) return { ...DEFAULT_FLAGS };
      return { emp_name: row.emp_name || '', face_registered: 'N', hr_admin: 'N', empcode: '' };
    } catch (e4) {
      logger.info(`[get_employee_flags] Attempt 4 (EMPLOYEE only) failed: ${e4.message ?? e4}`);
      return { ...DEFAULT_FLAGS };
    }
  } finally {
    await connection?.close();
  }
};

// ---------------------------------------------------------------------------
// Two-step DB authentication — mirrors `authenticate_user` in the FastAPI
// LMS-Backend (repositories/user_repository.py):
//   1. SEC_USERNAME (ERP HR admins, datacrypt-encrypted password, mobile
//      variants with/without leading zero, or ECODE)
//   2. HR_EMP_MASTER (plain-text password, mobile variants / ATDTCARD# / EMPCODE)
//   3. bare EMPLOYEE fallback
// ---------------------------------------------------------------------------

const authenticateStep = async (username, password) => {
  let connection;
  try {
    connection = await getDirectConnection();

    const m = String(username).trim();
    const mWith0 = m.startsWith('0') ? m : `0${m}`;
    const mNo0 = m.startsWith('0') ? m.substring(1) : m;

    // STEP 1: SEC_USERNAME (ERP HR admin)
    let secRow = null;
    try {
      const r1 = await connection.execute(
        `SELECT USRID AS "usrid", DESCR AS "descr", PASWD AS "paswd", MOBILE AS "mobile", ECODE AS "ecode", ULEVL AS "ulevl"
         FROM SEC_USERNAME
         WHERE TO_CHAR(MOBILE) IN (:m1, :m2, :m3) AND STATS = 'E'`,
        { m1: m, m2: mWith0, m3: mNo0 },
        OBJ
      );
      secRow = r1.rows?.[0] ?? null;
      if (!secRow) {
        const r2 = await connection.execute(
          `SELECT USRID AS "usrid", DESCR AS "descr", PASWD AS "paswd", MOBILE AS "mobile", ECODE AS "ecode", ULEVL AS "ulevl"
           FROM SEC_USERNAME WHERE ECODE = :ec AND STATS = 'E'`,
          { ec: m },
          OBJ
        );
        secRow = r2.rows?.[0] ?? null;
      }
    } catch (e) {
      logger.info(`[AUTH] SEC_USERNAME query failed: ${e.message ?? e}`);
    }

    let secAuthenticated = false;
    if (secRow) {
      let storedPaswd = null;
      try {
        const dec = await connection.execute(
          `SELECT datacrypt.decryptdata(:p) AS "dec" FROM DUAL`,
          { p: secRow.paswd },
          OBJ
        );
        const decVal = dec.rows?.[0]?.dec;
        storedPaswd = decVal ? String(decVal).trim() : null;
      } catch (e) {
        logger.info(`[AUTH] datacrypt.decryptdata failed for USRID=${secRow.usrid}: ${e.message ?? e}`);
        storedPaswd = decodeSecPaswd(String(secRow.paswd ?? ''));
      }

      if ((storedPaswd ?? '').trim() === (password ?? '').trim()) {
        secAuthenticated = true;
      } else {
        logger.info(`[AUTH] SEC_USERNAME found but password mismatch for ${username}, trying HR_EMP_MASTER`);
      }
    }

    if (secAuthenticated) {
      const usridNumeric = secRow.usrid;
      const empName = String(secRow.descr ?? '').trim();
      let empcode = String(secRow.ecode ?? '').trim();
      let card_no = null;
      let hasEmployeeFeatures = false;

      if (empcode) {
        const r = await connection.execute(
          `SELECT TO_CHAR(h.old_empcode) AS "card_no", h.NAME AS "name", h.EMPCODE AS "empcode"
           FROM HR_EMP_MASTER h
           WHERE h.old_EMPCODE = :ec
           ORDER BY ${ACTIVE_FIRST}`,
          { ec: empcode },
          OBJ
        );
        const row = r.rows?.[0];
        if (row) {
          card_no = row.card_no ? String(row.card_no) : null;
          hasEmployeeFeatures = true;
        }
      }

      if (!hasEmployeeFeatures && secRow.mobile) {
        const mv = String(secRow.mobile).trim();
        const mvW = mv.startsWith('0') ? mv : `0${mv}`;
        const mvNo0 = mv.startsWith('0') ? mv.substring(1) : mv;
        const r = await connection.execute(
          `SELECT TO_CHAR(h.old_empcode) AS "card_no", h.NAME AS "name", h.EMPCODE AS "empcode"
           FROM HR_EMP_MASTER h
           WHERE h."MOBILE#" IN (:mv1, :mv2, :mv3)
           ORDER BY ${ACTIVE_FIRST}`,
          { mv1: mv, mv2: mvW, mv3: mvNo0 },
          OBJ
        );
        const row = r.rows?.[0];
        if (row) {
          card_no = row.card_no ? String(row.card_no) : null;
          hasEmployeeFeatures = true;
          if (!empcode) empcode = String(row.empcode ?? '').trim();
        }
      }

      let companies = [];
      let companyList = [];
      let branches = [];
      let branchList = [];

      try {
        const r = await connection.execute(
          `SELECT sc.COMPC AS "compc", NVL(ci.DESCR, TO_CHAR(sc.COMPC)) AS "name"
           FROM SEC_USERCMPN sc
           LEFT JOIN COMPANY_INFO ci ON ci.COMPC = sc.COMPC
           WHERE sc.USRID = :usrid
           ORDER BY sc.COMPC`,
          { usrid: usridNumeric },
          OBJ
        );
        const rows = r.rows ?? [];
        companies = rows.map((row) => String(row.compc));
        companyList = rows.map((row) => ({ code: String(row.compc), name: String(row.name ?? row.compc) }));
      } catch (e) {
        logger.info(`[AUTH] SEC_USERCMPN query failed for USRID=${usridNumeric}: ${e.message ?? e}`);
      }

      try {
        const r = await connection.execute(
          `SELECT sb.BRNCH AS "brnch", NVL(cl.DESCR, TO_CHAR(sb.BRNCH)) AS "name", cl.COMPC AS "compc"
           FROM SEC_USERBRCH sb
           LEFT JOIN COM_LOCATION cl ON TO_CHAR(cl.LCODE) = TO_CHAR(sb.BRNCH)
           WHERE sb.USRID = :usrid
           ORDER BY cl.COMPC, sb.BRNCH`,
          { usrid: usridNumeric },
          OBJ
        );
        // SEC_USERBRCH holds only a branch code, and codes repeat across
        // companies (YDC: code 3 is a branch of companies 2, 3 and 4), so the
        // join above returns one row per company owning the code. A branch
        // right applies to the user's own companies (SEC_USERCMPN): keep the
        // rows of those companies, and fall back to every row only when none
        // of them owns the code, as before.
        const own = new Set(companies);
        const all = r.rows ?? [];
        const rows = all.filter((row) => {
          const mine = all.filter((x) => String(x.brnch) === String(row.brnch) && own.has(String(x.compc ?? '').trim()));
          return mine.length === 0 || own.has(String(row.compc ?? '').trim());
        });
        branches = [...new Set(rows.map((row) => String(row.brnch)))];
        branchList = rows.map((row) => ({
          code: String(row.brnch),
          name: String(row.name ?? row.brnch),
          compc: row.compc !== null && row.compc !== undefined ? String(row.compc).trim() : null,
        }));
      } catch (e) {
        logger.info(`[AUTH] SEC_USERBRCH query failed for USRID=${usridNumeric}: ${e.message ?? e}`);
      }

      return {
        card_no: card_no || username,
        user_paswd: null,
        emp_name: empName,
        hr_admin: 'Y',
        face_registered: 'N',
        empcode,
        allowed_companies: companies,
        allowed_branches: branches,
        company_list: companyList,
        branch_list: branchList,
        can_edit_salary: String(secRow.ulevl ?? '').trim().toUpperCase() === 'M',
        has_self_service: hasEmployeeFeatures,
        has_employee_features: hasEmployeeFeatures,
      };
    }

    // STEP 2: HR_EMP_MASTER (normal employee)
    const l = String(username).trim();
    const lW0 = l.startsWith('0') ? l : `0${l}`;
    const lNo0 = l.startsWith('0') ? l.substring(1) : l;

    try {
      const r = await connection.execute(
        `SELECT TO_CHAR(h.old_empcode) AS "card_no", h.user_paswd AS "user_paswd", h.NAME AS "name",
                h.EMPCODE AS "empcode", h."ATDTCARD#" AS "atdtcard", h.STATUS AS "status"
         FROM HR_EMP_MASTER h
         WHERE h."MOBILE#" IN (:l1, :l2, :l3)
            OR h."ATDTCARD#" = :l4 OR h.EMPCODE = :l5
         ORDER BY ${ACTIVE_FIRST}`,
        { l1: l, l2: lW0, l3: lNo0, l4: l, l5: l },
        OBJ
      );
      const row = r.rows?.[0];
      if (row) {
        const card_no = row.card_no ? String(row.card_no) : (row.atdtcard ? String(row.atdtcard) : null);
        const storedPaswd = String(row.user_paswd ?? '').trim();
        if (storedPaswd && storedPaswd !== String(password ?? '').trim()) {
          return null;
        }

        // Someone who has left keeps their record and their history, but not
        // their access. Checked AFTER the password so a wrong password still
        // answers "invalid credentials" and this never becomes a way to probe
        // who has left the company.
        if (!isActiveStatus(row.status)) {
          logger.info(
            `[AUTH] login refused for ${row.empcode} — employment status is ${String(row.status ?? '').trim() || 'unset'}`,
          );
          return { blocked: 'LEFT', emp_name: String(row.name ?? '').trim() };
        }
        return {
          card_no,
          user_paswd: row.user_paswd,
          emp_name: String(row.name ?? '').trim(),
          hr_admin: 'N',
          face_registered: 'N',
          empcode: String(row.empcode ?? '').trim(),
          allowed_companies: [],
          allowed_branches: [],
          company_list: [],
          branch_list: [],
          has_self_service: true,
          has_employee_features: true,
        };
      }
    } catch (e) {
      logger.info(`[AUTH] HR_EMP_MASTER query failed: ${e.message ?? e}`);
    }

    // Fallback: EMPLOYEE table
    try {
      const r = await connection.execute(
        `SELECT TO_CHAR(CARD_NO) AS "card_no", USER_PASWD AS "user_paswd" FROM EMPLOYEE
         WHERE TO_CHAR(CARD_NO) = :e1
            OR TO_CHAR(MOBILE_NO) = :e1
            OR EMP_NO = :e1`,
        { e1: l },
        OBJ
      );
      const row = r.rows?.[0];
      if (row) {
        const storedPaswd = String(row.user_paswd ?? '').trim();
        if (storedPaswd && storedPaswd !== String(password ?? '').trim()) {
          return null;
        }
        return {
          card_no: row.card_no ? String(row.card_no) : l,
          user_paswd: row.user_paswd,
          emp_name: '',
          hr_admin: 'N',
          face_registered: 'N',
          empcode: '',
          allowed_companies: [],
          allowed_branches: [],
          company_list: [],
          branch_list: [],
          has_self_service: true,
          has_employee_features: true,
        };
      }
    } catch (e) {
      logger.info(`[AUTH] EMPLOYEE fallback failed: ${e.message ?? e}`);
    }

    return null;
  } finally {
    await connection?.close();
  }
};

// Mirrors `login_user` in the FastAPI LMS-Backend (services/auth_service.py):
// two-step DB auth, then overlay face_registered/emp_name/empcode via
// get_employee_flags, then shape the response like FastAPI's LoginResponse.
export const authenticateUser = async (username, password, deviceId = null) => {
  const user = await authenticateStep(username, password);
  if (!user) return null;
  // Right credentials, but the person no longer works here. Passed up as its
  // own outcome so the caller can say so instead of "invalid credentials".
  if (user.blocked) return user;
  if (user.card_no) {
    try {
      const flags = await getEmployeeFlags(user.card_no);
      user.face_registered = flags.face_registered ?? 'N';
      if (!user.emp_name) user.emp_name = flags.emp_name || '';
      if (!user.empcode) user.empcode = flags.empcode || '';
    } catch (e) {
      logger.info(`[LOGIN] get_employee_flags failed (non-fatal): ${e.message ?? e}`);
    }
  }

  return {
    status: 'SUCCESS',
    card_no: user.card_no,
    emp_name: user.emp_name || '',
    face_registered: (user.face_registered ?? 'N') === 'Y',
    hr_admin: (user.hr_admin ?? 'N') === 'Y',
    has_self_service: user.has_self_service ?? true,
    has_employee_features: user.has_employee_features ?? true,
    allowed_companies: user.allowed_companies ?? [],
    allowed_branches: user.allowed_branches ?? [],
    company_list: user.company_list ?? [],
    branch_list: user.branch_list ?? [],
    can_edit_salary: user.can_edit_salary ?? false,

    // Added fields — every existing key above is untouched, so current clients
    // are unaffected. The token authorises offline location sync, which unlike
    // the rest of this API accepts data for a card and so cannot take the card
    // on trust. Long-lived on purpose: a phone offline for a week must still be
    // able to upload its backlog without a login it cannot perform.
    session_token: user.card_no ? issueEmployeeToken(user.card_no, deviceId) : null,
    session_expires_in_days: employeeSessionDays(),
  };
};

const getEmergencyContact = async (connection, card_no) => {
  try {
    const card = String(card_no);
    const prefix = card.includes('.') ? card.split('.')[0] : card;
    const r = await connection.execute(
      `SELECT NAME AS "name", RELATIONSHIP AS "relationship", PHONE AS "phone"
       FROM LMS_EMERGENCY_CONTACT
       WHERE CARD_NO = :card OR CARD_NO = :prefix
       ORDER BY UPDATED_AT DESC`,
      { card, prefix },
      { outFormat: 4002 }
    );
    const row = r.rows?.[0];
    if (row && (row.name || row.phone)) {
      return {
        name: row.name || '',
        // `relation` is what the app reads; `relationship` is what this endpoint
        // has always returned and what the web reads. One stored column, both
        // spellings, so neither client has to change.
        relation: row.relationship || '',
        relationship: row.relationship || '',
        phone: row.phone || '',
        phone_number: row.phone || '',
      };
    }
  } catch (e) {
    logger.info(`[PROFILE] emergency contact lookup failed for ${card_no}: ${e.message ?? e}`);
  }
  return null;
};

/**
 * Blank out the placeholders HRMS stores for "not set".
 *
 * The profile screen renders whatever it is given, so a literal '-' or 'null'
 * coming out of the DB used to be shown to the employee as their branch. A
 * missing value must reach the app as null, never as text that looks like one.
 */
const cleanValue = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s || s === '-' || s === '--') return null;
  return /^(null|n\/a|na|nil|none)$/i.test(s) ? null : s;
};

export const getProfile = async (card_no) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const ydcEmpcd = await ydcEmpcdExpression(connection, 'ym');
    const sql = `
      SELECT TO_CHAR(h.OLD_EMPCODE) AS "card_no",
       h.OLD_EMPCODE AS "empcode",
       ${MOBILE_EMP_CODE === 'atdtcard'
    ? `COALESCE(TRIM(h."ATDTCARD#"), TO_CHAR(h.EMPNO), h.OLD_EMPCODE)`
    : `NVL(TO_CHAR(h.EMPNO), h.OLD_EMPCODE)`} AS "emp_no",
       (SELECT MAX(${ydcEmpcd}) FROM HR_EMP_MASTER ym
         WHERE ym.OLD_EMPCODE = h.OLD_EMPCODE AND ym.UNIT_ID = h.UNIT_ID) AS "ydc_empcd",
       TRIM(TO_CHAR(h.GRADE_CD)) AS "cadre",
       TO_CHAR(h.DTOFCONFIRM, 'YYYY-MM-DD') AS "confirmation_date",
       h.NAME AS "emp_name",
       -- h.USER_PASWD                               AS "password",
       h.DEPT_NAME AS "department",
       substr(h.sex,1,1) AS "gender",
       -- The view's designation, else straight from HR_DESG (own company first,
       -- then by code alone) so a blank view value never reaches the app.
       COALESCE(TRIM(h.DESG_DESC),
         (SELECT MAX(TRIM(g.DESG_DESC)) FROM HR_DESG g
           WHERE TO_CHAR(g.DESG_CD) = TO_CHAR(h.DESG_CD) AND g.COMPC = h.UNIT_ID),
         (SELECT MAX(TRIM(g.DESG_DESC)) FROM HR_DESG g WHERE TO_CHAR(g.DESG_CD) = TO_CHAR(h.DESG_CD))) AS "designation",
       h.EMAIL AS "email_address",
       h."MOBILE#" AS "mobile_no",
       TO_CHAR(h.DTOFBRTH, 'YYYY-MM-DD') AS "date_of_birth",
       TO_CHAR(h.DTOFAPPT, 'YYYY-MM-DD') AS "date_of_join",
       h.FHNAME AS "father_name",
       h.NICNO AS "nic_no",
       h.UNIT_ID AS "compc",
       h.UNIT_NAME AS "compcnm",
       h.LOCATION AS "brnch",
       h.LOC_NAME AS "brnchnm",
       h.LOC_NAME AS "location",
       -- HR_EMP_MASTER_VIEW has no PATH column; the photo path lives on the table.
       (SELECT MAX(m.PATH) FROM HR_EMP_MASTER m
         WHERE m.OLD_EMPCODE = h.OLD_EMPCODE AND m.UNIT_ID = h.UNIT_ID) AS "photo_path",
       -- CNIC expiry. HR_EMP_MASTER.NIC_DATE is the only populated source: the
       -- EMPLOYEE view hard-codes NIC_EXP_DATE as NULL, and NIC_DATE is an expiry
       -- (a fifth of the values are future dates, 2050 for lifetime cards).
       -- Years before 1950 are mistyped entries (e.g. year 0019), not dates.
       (SELECT TO_CHAR(MAX(m.NIC_DATE), 'YYYY-MM-DD') FROM HR_EMP_MASTER m
         WHERE m.OLD_EMPCODE = h.OLD_EMPCODE AND m.UNIT_ID = h.UNIT_ID
           AND m.NIC_DATE >= DATE '1950-01-01') AS "nic_exp_date"
  FROM HR_EMP_MASTER_view h
 WHERE TO_CHAR(h.OLD_EMPCODE) = :card_no
    OR h."ATDTCARD#" = :card_no
    OR h.old_EMPCODE = :card_no
 ORDER BY CASE WHEN TO_CHAR(h.OLD_EMPCODE) = :card_no THEN 0 ELSE 1 END,
          ${activeFirstOrderSql('h', { rowid: false })}
      FETCH FIRST 1 ROWS ONLY
    `;
    const result = await connection.execute(sql, { card_no }, { outFormat: 4002 });
    const row = result.rows?.[0] ?? null;
    if (!row) return null;

    const resolvedCard = row.card_no || card_no;
    const photoAbs = photoAbsFromStoredPath(cleanValue(row.photo_path));
    delete row.photo_path;

    const profileData = {};
    for (const [k, v] of Object.entries(row)) profileData[k] = cleanValue(v);

    // The card number the app asked with, echoed under the spellings it reads.
    profileData.card_no = cleanValue(resolvedCard);
    profileData.card_no1 = profileData.card_no;

    // Aliases for the same organization values — the app accepts several
    // spellings and picks the first present; sending both costs nothing.
    profileData.company_name = profileData.compcnm;
    profileData.company_code = profileData.compc;
    profileData.branch_name = profileData.brnchnm;
    profileData.branch = profileData.brnchnm;
    profileData.city = profileData.location;
    profileData.employee_code = profileData.emp_no;
    profileData.emp_code = profileData.emp_no;
    profileData.confirm_date = profileData.confirmation_date;

    profileData.emergency_contact = await getEmergencyContact(connection, resolvedCard);

    // The employee's own roster (shift window, weekly offs, grace), so the app
    // stops assuming Sat/Sun off and 09:30-18:00 for everyone.
    try {
      profileData.work_schedule = await getWorkSchedule(resolvedCard, connection);
    } catch (e) {
      logger.info(`[PROFILE] work schedule unavailable for ${resolvedCard}: ${e.message ?? e}`);
      profileData.work_schedule = null;
    }

    // Same photo HRMS web shows (HR_EMP_MASTER.PATH). Absolute, and only when
    // the file is really on disk — an URL that always 404s would make the app
    // show a broken image instead of its initials placeholder. ?v=<file mtime>
    // changes on every upload, so the app's image cache refreshes.
    profileData.profile_picture_url = profilePictureUrl(resolvedCard, photoAbs);

    return profileData;
  } finally {
    await connection?.close();
  }
};

// Mirrors `lookup_by_phone` in the FastAPI LMS-Backend (repositories/user_repository.py):
// matches mobile (with/without leading zero) / ATDTCARD# / EMPCODE against
// HR_EMP_MASTER, falling back to a bare EMPLOYEE lookup.
export const lookupByPhone = async (phone) => {
  let connection;
  try {
    connection = await getDirectConnection();

    try {
      const r = await connection.execute(
        `SELECT TO_CHAR(h.old_empcode) AS "card_no", h.NAME AS "name", h.EMPCODE AS "empcode", h."ATDTCARD#" AS "atdtcard"
         FROM HR_EMP_MASTER h
         WHERE h."MOBILE#" = :login
            OR h."MOBILE#" = '0' || :login
            OR h."ATDTCARD#" = :login
            OR h.EMPCODE = :login
         ORDER BY ${ACTIVE_FIRST}`,
        { login: phone },
        OBJ
      );
      const row = r.rows?.[0];
      if (row) {
        const card_no = row.card_no ? String(row.card_no) : (row.atdtcard ? String(row.atdtcard) : null);
        if (card_no) {
          return { card_no, emp_name: row.name || '', empcode: row.empcode || '' };
        }
      }
    } catch (e) {
      logger.info(`[LOOKUP] HR_EMP_MASTER query failed: ${e.message ?? e}`);
    }

    // Fallback to EMPLOYEE
    const r2 = await connection.execute(
      `SELECT TO_CHAR(CARD_NO) AS "card_no", EMP_NAME AS "emp_name", EMP_NO AS "emp_no"
       FROM EMPLOYEE
       WHERE TO_CHAR(MOBILE_NO) = :login
          OR TO_CHAR(MOBILE_NO) = '0' || :login
          OR TO_CHAR(CARD_NO) = :login
          OR EMP_NO = :login`,
      { login: phone },
      OBJ
    );
    const row2 = r2.rows?.[0];
    if (row2) {
      return {
        card_no: row2.card_no !== null && row2.card_no !== undefined ? String(row2.card_no) : null,
        emp_name: row2.emp_name || '',
        empcode: row2.emp_no || '',
      };
    }

    return null;
  } finally {
    await connection?.close();
  }
};

// Mirrors `get_user_by_login` in the FastAPI LMS-Backend (repositories/user_repository.py).
// Used only to resolve the currently-stored password for the old-password check.
const getUserByLogin = async (login) => {
  let connection;
  try {
    connection = await getDirectConnection();

    try {
      const r = await connection.execute(
        `SELECT TO_CHAR(h.old_empcode) AS "card_no", h.USER_PASWD AS "user_paswd", h.NAME AS "name",
                NVL(h.HR_ADMIN, 'N') AS "hr_admin", h.EMPCODE AS "empcode", h."ATDTCARD#" AS "atdtcard"
         FROM HR_EMP_MASTER h
         WHERE h."MOBILE#" = :login
            OR h."MOBILE#" = '0' || :login
            OR h."ATDTCARD#" = :login
            OR h.EMPCODE = :login
         ORDER BY ${ACTIVE_FIRST}`,
        { login },
        OBJ
      );
      const row = r.rows?.[0];
      if (row) {
        const card_no = row.card_no ? String(row.card_no) : (row.atdtcard ? String(row.atdtcard) : null);
        return {
          card_no,
          user_paswd: row.user_paswd,
          emp_name: row.name || '',
          hr_admin: String(row.hr_admin || 'N').trim().toUpperCase(),
          empcode: row.empcode || '',
        };
      }
    } catch (e) {
      logger.info(`[LOGIN] HR_EMP_MASTER query failed: ${e.message ?? e}`);
    }

    // Fallback to EMPLOYEE table
    const r2 = await connection.execute(
      `SELECT card_no AS "card_no", USER_PASWD AS "user_paswd"
       FROM EMPLOYEE
       WHERE TO_CHAR(MOBILE_NO) = :login
          OR TO_CHAR(MOBILE_NO) = '0' || :login
          OR TO_CHAR(CARD_NO) = :login
          OR EMP_NO = :login`,
      { login },
      OBJ
    );
    const row2 = r2.rows?.[0];
    if (row2) {
      return {
        card_no: row2.card_no !== null && row2.card_no !== undefined ? String(row2.card_no) : null,
        user_paswd: row2.user_paswd,
      };
    }

    return null;
  } finally {
    await connection?.close();
  }
};

// Mirrors `update_password` in the FastAPI LMS-Backend (repositories/user_repository.py).
// Note: writes EMPLOYEE.CARD_NO with the raw identifier passed in (which may be a
// mobile / ATDTCARD# / EMPCODE, not necessarily the resolved CARD_NO) — this
// mirrors FastAPI's existing behavior exactly, quirk included.
const updatePasswordRow = async (card_no, newPassword) => {
  let connection;
  try {
    connection = await getDirectConnection();
    await connection.execute(
      `UPDATE EMPLOYEE SET USER_PASWD = :hash WHERE card_no = :card`,
      { hash: newPassword, card: card_no },
      { autoCommit: true }
    );
    return { status: 'success', message: 'Password updated' };
  } catch (err) {
    return { status: 'error', message: err.message };
  } finally {
    await connection?.close();
  }
};

// Mirrors `change_password` in the FastAPI LMS-Backend (services/auth_service.py):
// resolve the account via get_user_by_login, compare the old password against
// EMPLOYEE.USER_PASWD (plain text), then update EMPLOYEE.USER_PASWD.
export const changePassword = async (card_no, old_password, new_password) => {
  const user = await getUserByLogin(card_no);
  if (!user) return { success: false };

  const stored = String(user.user_paswd ?? '').trim();
  if (stored && String(old_password ?? '').trim() !== stored) {
    return { success: false };
  }

  const result = await updatePasswordRow(card_no, new_password);
  return { success: result.status === 'success' };
};

export const saveEmergencyContact = async (card_no, name, relationship, phone) => {
  let connection;
  try {
    connection = await getDirectConnection();
    await connection.execute(
      `
      MERGE INTO LMS_EMERGENCY_CONTACT t
      USING (SELECT :card AS CARD_NO FROM DUAL) s
      ON (t.CARD_NO = s.CARD_NO)
      WHEN MATCHED THEN UPDATE SET
          t.NAME = :name, t.RELATIONSHIP = :rel, t.PHONE = :phone,
          t.UPDATED_AT = SYSDATE
      WHEN NOT MATCHED THEN INSERT (CARD_NO, NAME, RELATIONSHIP, PHONE, UPDATED_AT)
          VALUES (:card, :name, :rel, :phone, SYSDATE)
      `,
      {
        card: String(card_no).slice(0, 30),
        name: String(name || '').slice(0, 200),
        rel: String(relationship || '').slice(0, 100),
        phone: String(phone || '').slice(0, 50),
      },
      { autoCommit: true }
    );
    return { status: 'success', message: 'Emergency contact saved' };
  } catch (err) {
    // The ORA text belongs in the log, never in the employee's face.
    logger.error({ err }, `[PROFILE] emergency contact save failed for ${card_no}`);
    return { status: 'error', message: 'Emergency contact could not be saved. Please try again.' };
  } finally {
    await connection?.close();
  }
};

