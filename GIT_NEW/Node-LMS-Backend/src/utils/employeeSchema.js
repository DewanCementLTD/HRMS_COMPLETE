import { logger } from './logger.js';

const OUT_ARRAY = 4001;
let ydcEmpcdColumn = null;

export const hasYdcEmpcd = async (connection) => {
  if (ydcEmpcdColumn !== null) return ydcEmpcdColumn;
  try {
    const result = await connection.execute(
      `SELECT COUNT(*) FROM USER_TAB_COLS
        WHERE TABLE_NAME = 'HR_EMP_MASTER' AND COLUMN_NAME = 'YDC_EMPCD'`,
      {},
      { outFormat: OUT_ARRAY },
    );
    ydcEmpcdColumn = Number(result.rows?.[0]?.[0] ?? 0) > 0;
  } catch (e) {
    logger.warn(`[HRMS] YDC_EMPCD schema lookup failed: ${e.message ?? e}`);
    return false;
  }
  return ydcEmpcdColumn;
};

export const ydcEmpcdExpression = async (connection, alias) => {
  if (!/^[a-z][a-z0-9_]*$/i.test(alias)) {
    throw new TypeError('Invalid HR_EMP_MASTER alias');
  }
  return (await hasYdcEmpcd(connection))
    ? `TRIM(${alias}.YDC_EMPCD)`
    : 'CAST(NULL AS VARCHAR2(100))';
};

// HR_EMP_MASTER's column set differs between tenants (the YDC ERP schema is
// not the sysnovix one), so code that reads optional columns asks first.
let empMasterColumns = null;

/** Upper-case names of every HR_EMP_MASTER column (cached; empty Set on failure). */
export const hrEmpMasterColumns = async (connection) => {
  if (empMasterColumns) return empMasterColumns;
  try {
    const result = await connection.execute(
      `SELECT COLUMN_NAME FROM USER_TAB_COLS WHERE TABLE_NAME = 'HR_EMP_MASTER'`,
      {},
      { outFormat: OUT_ARRAY },
    );
    const cols = new Set((result.rows ?? []).map((r) => String(r[0]).toUpperCase()));
    if (cols.size) empMasterColumns = cols;
    return cols;
  } catch (e) {
    logger.warn(`[HRMS] HR_EMP_MASTER column lookup failed: ${e.message ?? e}`);
    return new Set();
  }
};
