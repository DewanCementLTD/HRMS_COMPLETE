-- YDC ONLY (schema HRMS, RBAC installed by 2026-12-23_rbac.sql).
--
-- Recruitment "Download all" needs the export right (PRINT) on HW.HW_HR_ADMIN.
-- 1. That screen was registered without an export action: add it, so HRMS Admin
--    can also tick or untick it from now on.
-- 2. Give export to everyone who has the HR admin pages today: every role, and
--    every user-specific grant, that has view on this screen.
-- User blocks (PTYPE 'B') are not changed, and a block still wins.
-- Safe to run twice.
--
-- Rollback: rollback/2027-01-01_recruitment_export_right_ROLLBACK.sql

UPDATE SEC_MODULE_S SET PRINT = 'Y'
 WHERE SYSTM = 'HW' AND MODUL = 'HW_HR_ADMIN' AND EXTNS = 'WEB';
-- expected: 1 row

UPDATE SEC_ROLEPERM SET PRINT = 'Y'
 WHERE SYSTM = 'HW' AND MODUL = 'HW_HR_ADMIN' AND QUERY = 'Y';
-- expected: 1 row or more ("HR Admin (legacy)" and any role made since)

UPDATE SEC_USERPERM SET PRINT = 'Y'
 WHERE SYSTM = 'HW' AND MODUL = 'HW_HR_ADMIN' AND QUERY = 'Y' AND NVL(PTYPE, 'G') <> 'B';
-- expected: 0 rows or more

INSERT INTO SEC_UPD_DEL_LOG (TABLE_NAME, PRIMARY_KEY_VALUE, USRID, FROM_TOOL, TRAN_TIME, TRAN_TYPE, NEW_VALUE)
VALUES ('RBAC', 'HW.HW_HR_ADMIN', 'SCRIPT', '2027-01-01_recruitment_export_right.sql', SYSDATE, 'RBAC_EXPORT_RIGHT',
        'Export right given to every role and user grant that has view on HW.HW_HR_ADMIN');

COMMIT;
