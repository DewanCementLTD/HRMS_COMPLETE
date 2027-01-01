-- YDC ONLY (schema HRMS, RBAC installed by 2026-12-23_rbac.sql). Run by hand.
--
-- Recruitment "Download all" needs the export right (PRINT) on HW.HW_HR_ADMIN.
-- That screen was registered without an export action, so HRMS Admin cannot
-- tick it for a role or a user. This only makes the right available: nobody
-- receives it until it is granted there. Full admins (HRMS Admin) do not need it.
--
-- Rollback: rollback/2027-01-01_recruitment_export_right_ROLLBACK.sql

UPDATE SEC_MODULE_S SET PRINT = 'Y'
 WHERE SYSTM = 'HW' AND MODUL = 'HW_HR_ADMIN' AND EXTNS = 'WEB';
-- expected: 1 row updated

COMMIT;
