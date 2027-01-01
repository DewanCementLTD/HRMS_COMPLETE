import oracledb from 'oracledb';

/**
 * Replaces the Oracle pool with `handler(sql, binds)` -> result. Call it before
 * importing any service (database.js opens its pool at import). Returns the
 * list of every statement that was run.
 */
export const installFakeOracle = (handler) => {
  const ran = [];
  oracledb.createPool = async () => ({
    getConnection: async () => ({
      execute: async (sql, binds = {}) => {
        ran.push({ sql, binds });
        return { rows: [], ...(await handler(sql, binds)) };
      },
      commit: async () => {}, rollback: async () => {}, close: async () => {},
    }),
    close: async () => {},
  });
  return ran;
};
