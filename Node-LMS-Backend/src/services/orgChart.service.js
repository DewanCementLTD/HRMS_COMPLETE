/**
 * Org chart service — flat, parent-pointer employee lists for the
 * organogram UI. The client builds the tree from `rpt_officer` (manager's
 * EMPCODE); this layer only resolves names and applies company/branch scope,
 * following the same resolved-join pattern as getEmployeeCard() in
 * hrms.service.js.
 */

import { getDirectConnection } from "../config/database.js";
import { empDirectFilter, andVisibleDept } from "../utils/hrmsFilters.js";
import { branchNameSql } from "../utils/branchName.js";

const OUT_OBJECT = 4002; // oracledb.OUT_FORMAT_OBJECT

const lowerKeys = (row) => {
  const out = {};
  for (const k of Object.keys(row)) out[k.toLowerCase()] = row[k];
  return out;
};

const ORG_CHART_SELECT = `
  SELECT
      h.EMPCODE, h.NAME, h.RPT_OFFICER, h.DEPT_NO, h.DESG_CD, h.GRADE_CD,
      TO_CHAR(h.UNIT_ID) AS UNIT_ID, h.LOCATION,
      (SELECT MIN(dg.DESG_DESC) FROM HR_DESG dg
         WHERE LTRIM(dg.DESG_CD,'0')=LTRIM(h.DESG_CD,'0') AND TO_CHAR(dg.COMPC)=TO_CHAR(h.UNIT_ID)) AS DESIGNATION,
      (SELECT MIN(d.DEPT_NAME) FROM HR_DEPT d
         WHERE LTRIM(d.DEPT_NO,'0')=LTRIM(h.DEPT_NO,'0') AND TO_CHAR(d.COMPC)=TO_CHAR(h.UNIT_ID)) AS DEPARTMENT,
      (SELECT u.UNIT_NAME FROM UNIT_MST u WHERE u.UNIT_ID = h.UNIT_ID) AS COMPANY_NAME,
      ${branchNameSql("h.LOCATION", "h.UNIT_ID")} AS BRANCH_NAME
  FROM HR_EMP_MASTER h`;

const mapRow = (raw) => {
  const r = lowerKeys(raw);
  for (const k of ["empcode", "name", "rpt_officer", "dept_no", "desg_cd", "designation", "department", "company_name", "location", "branch_name", "unit_id"]) {
    if (r[k] !== null && r[k] !== undefined) r[k] = String(r[k]).trim();
  }
  r.rpt_officer = r.rpt_officer || null;
  return r;
};

/**
 * Reporting officers who sit outside the loaded set (another company, branch
 * or department) would break the line and turn their reports into roots. They
 * are added as read-only "guest" rows: only active ones, never from a hidden
 * department, flagged external and cut off from their own manager so they
 * head the line of the people who report to them here.
 */
const withExternalManagers = async (connection, rows) => {
  const inView = new Set(rows.map((r) => r.empcode));
  const missing = [...new Set(rows.map((r) => r.rpt_officer).filter((m) => m && !inView.has(m)))];
  if (!missing.length) return rows;

  const guests = [];
  for (let i = 0; i < missing.length; i += 500) {
    const chunk = missing.slice(i, i + 500);
    const params = {};
    const ph = chunk.map((c, j) => { params[`m${j}`] = c; return `:m${j}`; }).join(", ");
    const hide = andVisibleDept("h");
    const res = await connection.execute(
      ORG_CHART_SELECT + ` WHERE TRIM(h.EMPCODE) IN (${ph}) AND (h.STATUS = 'A' OR h.STATUS IS NULL)${hide}`,
      params,
      { outFormat: OUT_OBJECT }
    );
    for (const raw of res.rows ?? []) {
      const g = mapRow(raw);
      if (inView.has(g.empcode)) continue;
      inView.add(g.empcode);
      guests.push({ ...g, rpt_officer: null, external: true });
    }
  }
  return [...rows, ...guests];
};

/** All active employees across the caller's allowed companies/branches. */
export const getOrgChartCompanyView = async (allowedCompanies = null, allowedBranches = null) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const params = {};
    const { sql: filterSql } = empDirectFilter(allowedCompanies, allowedBranches, params);

    const sql =
      ORG_CHART_SELECT +
      ` WHERE (h.STATUS = 'A' OR h.STATUS IS NULL)${filterSql} ORDER BY h.NAME`;

    const result = await connection.execute(sql, params, { outFormat: OUT_OBJECT });
    return withExternalManagers(connection, (result.rows ?? []).map(mapRow));
  } finally {
    await connection?.close();
  }
};

/**
 * Active employees in one employee's own department within their company
 * (self-service, no HR gate). Department spans branches so the department's
 * reporting line stays intact.
 */
export const getOrgChartBranchView = async (empcode) => {
  let connection;
  try {
    connection = await getDirectConnection();

    const own = (
      await connection.execute(
        `SELECT UNIT_ID, DEPT_NO FROM HR_EMP_MASTER WHERE EMPCODE = :e`,
        { e: empcode },
        { outFormat: OUT_OBJECT }
      )
    ).rows?.[0];
    if (!own) return [];
    const ownRow = lowerKeys(own);

    const dept = String(ownRow.dept_no ?? "").trim();
    if (!dept) return [];

    const params = { u: ownRow.unit_id, d: dept };
    const sql =
      ORG_CHART_SELECT +
      ` WHERE (h.STATUS = 'A' OR h.STATUS IS NULL) AND h.UNIT_ID = :u
          AND LTRIM(TRIM(h.DEPT_NO),'0') = LTRIM(:d,'0') ORDER BY h.NAME`;

    const result = await connection.execute(sql, params, { outFormat: OUT_OBJECT });
    return withExternalManagers(connection, (result.rows ?? []).map(mapRow));
  } finally {
    await connection?.close();
  }
};
