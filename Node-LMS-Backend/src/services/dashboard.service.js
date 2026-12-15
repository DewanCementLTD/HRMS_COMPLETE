import { getDirectConnection } from '../config/database.js';

import { logger } from '../utils/logger.js';
import { BRANCH_NAME_QUERY } from '../utils/branchName.js';
import { ydcEmpcdExpression } from '../utils/employeeSchema.js';
export const getDashboardData = async (card_no) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const ydcEmpcd = await ydcEmpcdExpression(connection, 'h');

    // Step 1: core employee record — mirrors FastAPI's get_dashboard in
    // repositories/user_repository.py: raw DEPT_NO/DESG_CD codes, HOD1
    // (not RPT_OFFICER), and isolated name lookups so one failure doesn't
    // crash the endpoint.
    let row = null;
    try {
      const result = await connection.execute(
        `SELECT h.EMPCODE AS "emp_pk",
       TO_CHAR(h.old_empcode) AS "card_no",
       h."ATDTCARD#" AS "emp_no",
       ${ydcEmpcd} AS "ydc_empcd",
       TRIM(TO_CHAR(h.GRADE_CD)) AS "cadre",
       h.NAME AS "emp_name",
       TO_CHAR(h.DTOFAPPT, 'YYYY-MM-DD') AS "date_of_join",
       h.NICNO AS "nic_no",
       TO_CHAR(h.DESG_CD) AS "designation",
       TO_CHAR(h.DEPT_NO) AS "department",
       h.UNIT_ID AS "compc",
       h.LOCATION AS "branch",
       h.HOD1 AS "hod"
  FROM HR_EMP_MASTER h
 WHERE TO_CHAR(h.old_empcode) = :card_no
    OR h."ATDTCARD#" = :card_no
    OR h.empcode = :card_no
        FETCH FIRST 1 ROWS ONLY`,
        { card_no },
        { outFormat: 4002 }
      );
      row = result.rows?.[0] ?? null;
    } catch (e) {
      logger.info(`[DASHBOARD] HR_EMP_MASTER + EMPLOYEE join failed for ${card_no}: ${e.message ?? e}`);
      // Fallback: HR_EMP_MASTER alone (no EMPLOYEE join)
      try {
        const result = await connection.execute(
          `SELECT
            h.EMPCODE                              AS "emp_pk",
            h."ATDTCARD#"                          AS "card_no",
            h."ATDTCARD#"                          AS "emp_no",
            ${ydcEmpcd}                            AS "ydc_empcd",
            TRIM(TO_CHAR(h.GRADE_CD))             AS "cadre",
            h.NAME                                 AS "emp_name",
            TO_CHAR(h.DTOFAPPT, 'YYYY-MM-DD')      AS "date_of_join",
            h.NICNO                                AS "nic_no",
            TO_CHAR(h.DESG_CD)                     AS "designation",
            TO_CHAR(h.DEPT_NO)                     AS "department",
            h.UNIT_ID                              AS "compc",
            h.LOCATION                             AS "branch",
            h.HOD1                                 AS "hod"
          FROM HR_EMP_MASTER h
          WHERE h."ATDTCARD#" = :card_no OR h.EMPCODE = :card_no
          FETCH FIRST 1 ROWS ONLY`,
          { card_no },
          { outFormat: 4002 }
        );
        row = result.rows?.[0] ?? null;
      } catch (e2) {
        logger.info(`[DASHBOARD] HR_EMP_MASTER fallback also failed for ${card_no}: ${e2.message ?? e2}`);
      }
    }

    if (!row) return null;

    // Isolated name lookups — any failure leaves the field as null
    const safeLookup = async (sql, value, tag) => {
      if (value === null || value === undefined) return null;
      try {
        const r = await connection.execute(sql, { v: value }, { outFormat: 4002 });
        const v = r.rows?.[0];
        return v ? Object.values(v)[0] ?? null : null;
      } catch (e) {
        logger.info(`[DASHBOARD] ${tag} lookup failed for value=${value}: ${e.message ?? e}`);
        return null;
      }
    };

    row.compcnm = await safeLookup(
      "SELECT DESCR AS V FROM COMPANY_INFO WHERE COMPC = :v",
      row.compc, "compcnm"
    );
    // Branch codes repeat per company in some schemas (YDC), so the name is
    // looked up on the employee's company as well as the code.
    row.brnchnm = null;
    if (row.branch !== null && row.branch !== undefined) {
      try {
        const r = await connection.execute(
          BRANCH_NAME_QUERY,
          { lcode: String(row.branch), compc: row.compc === null || row.compc === undefined ? null : String(row.compc) },
          { outFormat: 4002 }
        );
        row.brnchnm = r.rows?.[0]?.DESCR ?? null;
      } catch (e) {
        logger.info(`[DASHBOARD] brnchnm lookup failed for value=${row.branch}: ${e.message ?? e}`);
      }
    }
    row.hod_nm = await safeLookup(
      // HOD1 holds the HOD's mobile (10-digit key; MOBILE# may carry a leading 0),
      // older rows an EMPCODE — match either.
      `SELECT MAX(NAME) AS V FROM HR_EMP_MASTER
        WHERE EMPCODE = TO_CHAR(:v)
           OR (LENGTH(REGEXP_REPLACE(TO_CHAR(:v), '[^0-9]', '')) >= 10
               AND SUBSTR(REGEXP_REPLACE(NVL(TO_CHAR("MOBILE#"), 'x'), '[^0-9]', ''), -10)
                 = SUBSTR(REGEXP_REPLACE(TO_CHAR(:v), '[^0-9]', ''), -10)
               AND NVL(STATUS, 'A') = 'A')`,
      row.hod, "hod_nm"
    );

    // Resolve the department / designation codes to names for display. They are
    // added as separate fields rather than replacing `department` / `designation`,
    // which the FastAPI contract (and the Flutter client) expects to be the raw
    // codes. HR_DEPT / HR_DESG codes repeat across companies, so both lookups are
    // scoped by the employee's UNIT_ID.
    row.department_name = row.department === null || row.department === undefined ? null
      : await safeLookup(
          `SELECT DEPT_NAME AS V FROM HR_DEPT
            WHERE LTRIM(TO_CHAR(DEPT_NO), '0') = LTRIM(TO_CHAR(:v), '0')
              AND TO_CHAR(COMPC) = TO_CHAR(${Number(row.compc) || 0})`,
          row.department, "department_name"
        );
    row.designation_name = row.designation === null || row.designation === undefined ? null
      : await safeLookup(
          `SELECT DESG_DESC AS V FROM HR_DESG
            WHERE LTRIM(TO_CHAR(DESG_CD), '0') = LTRIM(TO_CHAR(:v), '0')
              AND TO_CHAR(COMPC) = TO_CHAR(${Number(row.compc) || 0})`,
          row.designation, "designation_name"
        );

    // Leave balance — isolated, may throw if ALL_LEAVE_BAL_V internals fail
    let balance = null;
    try {
      const balRow = (
        await connection.execute(
          `SELECT SUM(BALANCE) AS "balance" FROM ALL_LEAVE_BAL_V WHERE CARD_NO = :card_no`,
          { card_no: row.card_no ?? card_no },
          { outFormat: 4002 }
        )
      ).rows?.[0];
      balance = balRow?.balance ?? null;
    } catch (e) {
      logger.info(`[DASHBOARD] balance lookup failed for ${card_no}: ${e.message ?? e}`);
    }

    // FastAPI returns this through response_model=DashboardResponse, which
    // declares emp_pk/compc/branch/hod/balance as Optional[float] and therefore
    // COERCES them. EMPCODE is a VARCHAR in Oracle, so without this emp_pk goes
    // out as the string "100660.1" where the live backend sends the number
    // 100660.1 — a strongly-typed client (the Flutter app) throws on the cast.
    const toFloat = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isNaN(n) ? null : n;
    };

    return {
      ...row,
      emp_pk: toFloat(row.emp_pk),
      compc: toFloat(row.compc),
      branch: toFloat(row.branch),
      hod: toFloat(row.hod),
      balance: toFloat(balance) ?? 0,
    };
  } finally {
    await connection?.close();
  }
};
