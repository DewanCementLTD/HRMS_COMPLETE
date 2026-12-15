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
