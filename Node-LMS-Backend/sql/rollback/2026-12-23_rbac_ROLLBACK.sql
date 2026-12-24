-- Rollback for 2026-12-23_rbac.sql. Set RBAC_ENABLED=false (or remove it) in
-- .env.ydc and restart the API first, so nothing reads these objects.
-- Drops roles, role assignments and the web-only rows; legacy rows are untouched.
-- Rights added through the panel (SEC_USERPERM rows of web modules) are removed.

DROP TRIGGER SEC_UPD_DEL_LOG_RO;
DROP INDEX SEC_UPD_DEL_LOG_IX;
-- Keep the history rows written by the RBAC feature? Comment this out to keep them.
DELETE FROM SEC_UPD_DEL_LOG WHERE TRAN_TYPE LIKE 'RBAC%';

DROP TABLE SEC_USERROLE;
DROP TABLE SEC_ROLEPERM;
DROP TABLE SEC_ROLE;

DELETE FROM SEC_USERPERM WHERE SYSTM IN ('HW', 'MD', 'HA');
DELETE FROM SEC_MODULE_S WHERE SYSTM IN ('HW', 'MD', 'HA') AND EXTNS = 'WEB';
DELETE FROM SEC_SYSTEM_S WHERE SYSTM IN ('HW', 'MD', 'HA');
COMMIT;

DROP INDEX SEC_USERPERM_USR_IX;
ALTER TABLE SEC_USERPERM DROP CONSTRAINT SEC_USERPERM_PTYPE_CK;
ALTER TABLE SEC_USERPERM DROP (APPRV, PTYPE);
ALTER TABLE SEC_MODULE_S DROP (APPRV);

-- Drops every employee's mobile market-entry switch.
ALTER TABLE HR_EMP_MASTER DROP CONSTRAINT HR_EMP_MARKET_ENTRY_CK;
ALTER TABLE HR_EMP_MASTER DROP (MARKET_ENTRY);
