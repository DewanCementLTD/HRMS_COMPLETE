/**
 * Per-tenant behaviour switches, read from the process env (.env for
 * sysnovix, .env.ydc for YDC / hrms.d-tech.com.pk). The web app is shared by
 * both domains, so it learns these through GET /app/ui-config rather than at
 * build time. Defaults are the original (sysnovix) behaviour: a tenant only
 * differs when its env file says so.
 */
import 'dotenv/config';

const flag = (name, dflt) => {
  const v = String(process.env[name] ?? '').trim().toLowerCase();
  if (!v) return dflt;
  return v === 'true' || v === '1' || v === 'yes';
};

// Employee form: HOD 1 must be picked before saving. Default true.
export const HOD1_REQUIRED = flag('EMP_FORM_HOD1_REQUIRED', true);

// HOD 1/2 and Reporting Officer pickers: 'company' = only the employee's own
// company (default), 'all' = every active employee in the schema.
export const APPROVER_PICKER_SCOPE =
  String(process.env.APPROVER_PICKER_SCOPE ?? '').trim().toLowerCase() === 'all' ? 'all' : 'company';

// Codes the employee form writes for religion and marital status: 'text'
// (ISLM / S, M, W, D — default) or 'numeric', the YDC ERP's own codes
// (religion 1 Islam, 2 Hindu, 3 Christian; marital 1 Single, 2 Married).
// Writing text codes into a numeric schema breaks the ERP's forms and reports.
export const EMP_CODE_STYLE =
  String(process.env.EMP_CODE_STYLE ?? '').trim().toLowerCase() === 'numeric' ? 'numeric' : 'text';

// PF ledger monthly contribution: 'formula' (default, sysnovix) recomputes
// (earned gross - FPO) / 1.55 x 8.33% for permanent members; 'payroll' credits
// exactly what the tenant's own salary process deducted (YDC keeps its ERP rule,
// basic x 8.33%), counting only the months in which PF was actually deducted.
export const PF_CONTRIB_BASIS =
  String(process.env.PF_CONTRIB_BASIS ?? '').trim().toLowerCase() === 'payroll' ? 'payroll' : 'formula';

// Employee code the mobile profile shows (emp_no / employee_code / emp_code):
// 'empno' (default, sysnovix) = HR_EMP_MASTER.EMPNO; 'atdtcard' (YDC) = the
// ERP's own employee code kept in ATDTCARD#, falling back to EMPNO. YDC EMPNO
// holds old machine codes like "214 -133" that mean nothing to the employee.
export const MOBILE_EMP_CODE =
  String(process.env.MOBILE_EMP_CODE ?? '').trim().toLowerCase() === 'atdtcard' ? 'atdtcard' : 'empno';

// Role-based access control (SEC_ROLE / SEC_USERPERM, sql/2026-12-23_rbac.sql).
// YDC only. Off (default) = the original rule: any enabled SEC_USERNAME account
// is an HR admin, and the RBAC / Market Data endpoints do not exist (404).
export const RBAC_ENABLED = flag('RBAC_ENABLED', false);

// Market Data (field market visits, sql/2026-12-24_market_data.sql). YDC only.
// Off (default) = every /market route is a plain 404.
export const MARKET_DATA_ENABLED = flag('MARKET_DATA_ENABLED', false);

// Web portal design: 'carbon' (YDC, LMS-Web/src/app/carbon.css) or the original.
export const UI_THEME =
  String(process.env.UI_THEME ?? '').trim().toLowerCase() === 'carbon' ? 'carbon' : 'default';

export const uiConfig = () => ({
  ui_theme: UI_THEME,
  rbac_enabled: RBAC_ENABLED,
  market_data_enabled: MARKET_DATA_ENABLED,
  hod1_required: HOD1_REQUIRED,
  approver_picker_scope: APPROVER_PICKER_SCOPE,
  emp_code_style: EMP_CODE_STYLE,
});
