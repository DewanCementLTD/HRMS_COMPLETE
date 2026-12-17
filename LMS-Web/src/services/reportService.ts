import { apiRequest } from "./api";

/**
 * HR & Payroll report endpoints.
 *
 * `compc` / `brnch` are sent from the sidebar selection but the backend
 * re-resolves them against the HR admin's rights, so they are a request for
 * scope rather than a grant of it.
 */

// ── Shared shapes ─────────────────────────────────────────────────

export interface ReportMetaData {
  unit_id: number | null;
  /** Report merged across every company in the admin's rights. */
  all_companies?: boolean;
  unit_name: string;
  location: string | null;
  location_name: string;
  /** Resolved "Mon-YYYY" labels for the report's period bind(s). */
  period_labels: string[];
  filters: Record<string, string | number | null>;
  generated_at: string;
}

/** Cross-tab reports: one row per employee, one column per allowance/deduction. */
export interface PivotRow {
  code: string;
  /** Attendance machine card (HR_EMP_MASTER."ATDTCARD#"); blank when none. */
  card_no?: string;
  /** Set when the report spans all companies. */
  company?: string;
  unit_id?: number | null;
  employee_name: string;
  location?: string;
  /** Overtime hours (allowance report only; null elsewhere). */
  ot_hours?: number | null;
  values: Record<string, number>;
  total: number;
}
export interface PivotReport {
  columns: string[];
  rows: PivotRow[];
  column_totals: Record<string, number>;
  /** True only for the allowance report, which carries an OT Hours column. */
  has_ot_hours?: boolean;
  grand_total: number;
  meta: ReportMetaData;
}

/** Reconciliation reports: one block per allowance/deduction. */
export interface ReconRow {
  code: string;
  /** Attendance machine card (HR_EMP_MASTER."ATDTCARD#"); blank when none. */
  card_no?: string;
  /** Set when the report spans all companies. */
  company?: string;
  unit_id?: number | null;
  employee_name: string;
  from_amount: number;
  to_amount: number;
  variance: number;
}
export interface ReconGroup {
  trans_id: string;
  descr: string;
  rows: ReconRow[];
  totals: { from_amount: number; to_amount: number; variance: number };
}
export interface ReconReport {
  groups: ReconGroup[];
  meta: ReportMetaData;
}

export interface BankAdviceRow {
  code: string;
  /** Attendance machine card (HR_EMP_MASTER."ATDTCARD#"); blank when none. */
  card_no?: string;
  /** Set when the report spans all companies. */
  company?: string;
  unit_id?: number | null;
  employee_name: string;
  account_number: string;
  gross: number;
  total_allowance: number;
  total_deduction: number;
  salary_payable: number;
}
export interface BankAdviceGroup {
  bank_code: string;
  bank_name: string;
  branch_code: string;
  branch_name: string;
  location_name: string;
  rows: BankAdviceRow[];
  total: number;
}
export interface BankAdviceReport {
  groups: BankAdviceGroup[];
  grand_total: number;
  meta: ReportMetaData;
}

export interface AbsentSuppRow {
  sr_no: number;
  period: number;
  location_name: string;
  department: string;
  designation: string;
  code: string;
  /** Attendance machine card (HR_EMP_MASTER."ATDTCARD#"); blank when none. */
  card_no?: string;
  /** Set when the report spans all companies. */
  company?: string;
  unit_id?: number | null;
  employee_name: string;
  absent: number;
  s_days: number;
}
export interface AbsentSuppReport {
  rows: AbsentSuppRow[];
  meta: ReportMetaData;
}

export interface ActiveEmployeeRow {
  sr_no: number;
  unit: string;
  location: string;
  emp_type: string;
  code: string;
  /** Attendance machine card (HR_EMP_MASTER."ATDTCARD#"); blank when none. */
  card_no?: string;
  /** Set when the report spans all companies. */
  company?: string;
  unit_id?: number | null;
  employee_name: string;
  father_name: string;
  address: string;
  sex: string;
  date_of_birth: string;
  date_of_joining: string;
  date_of_confirm: string;
  designation: string;
  grade: string;
  department: string;
  section: string;
  phone: string;
  bank_account: string;
  nic: string;
  ntn: string;
  qualification: string;
  gross: number;
  basic: number;
  rebate: number;
  status: string;
}
export interface ActiveEmployeesReport {
  rows: ActiveEmployeeRow[];
  meta: ReportMetaData;
}

/** Complete Employee Detail — every relevant HR_EMP_MASTER field, one row per employee. */
export interface CompleteEmployeeRow {
  sr_no: number;
  unit_id: number | null;
  company: string;
  branch: string;
  code: string;
  ydc_code: string;
  attendance_card: string;
  employee_name: string;
  father_name: string;
  gender: string;
  date_of_birth: string;
  place_of_birth: string;
  cnic: string;
  cnic_expiry: string;
  religion: string;
  marital_status: string;
  blood_group: string;
  mobile: string;
  phone: string;
  email: string;
  address: string;
  permanent_address: string;
  department: string;
  designation: string;
  cadre: string;
  employment_type: string;
  status: string;
  date_of_joining: string;
  probation: string;
  date_of_confirmation: string;
  confirmed: string;
  reporting_officer: string;
  hod1: string;
  hod2: string;
  shift: string;
  working_hours: string;
  transfer_date: string;
  last_promotion: string;
  last_increment: string;
  resignation_date: string;
  resignation_reason: string;
  qualification: string;
  gross: number;
  basic: number;
  bank: string;
  bank_branch_code: string;
  account_no: string;
  ntn: string;
  eobi_no: string;
  pf_member: string;
  pf_member_since: string;
  tax_type: string;
  hold_salary: string;
  next_of_kin: string;
  next_of_kin_cnic: string;
  next_of_kin_mobile: string;
  next_of_kin_relation: string;
  emergency_contact: string;
  emergency_mobile: string;
  emergency_relation: string;
}
export interface CompleteEmployeeReport {
  rows: CompleteEmployeeRow[];
  meta: ReportMetaData;
}

export interface PfLedgerRow {
  sr_no: number;
  period: number;
  month_year: string;
  actual_basic: number;
  earned_basic: number;
  actual_gross: number;
  earned_gross: number;
  pf_contribution: number;
  balance: number;
}
export interface PfDetailReport {
  employee_header: { code: string; card_no?: string; name: string; unit: string; department: string; designation: string };
  ledger: PfLedgerRow[];
  totals: {
    actual_basic: number; earned_basic: number;
    actual_gross: number; earned_gross: number; pf_contribution: number;
  };
  account_summary: {
    employee_contribution: number;
    employer_contribution: number;
    loan_against_pf: number;
    permanent_withdrawal_pf: number;
    total_pf: number;
  };
  pw_withdrawals: { date: string; amount: number }[];
  meta: ReportMetaData;
}

export interface ReportPeriod {
  period: number;
  scode: string;
  status: string;
  period_frm: string;
  label: string;
}
export interface ReportLookups {
  unit_id: number | null;
  /** True when periods are months across every company (compc=ALL). */
  all_companies?: boolean;
  periods: ReportPeriod[];
  desg_groups: { desg_grp: string }[];
  deductions: { deduction_id: string; deduction_desc: string }[];
}

// ── Query building ────────────────────────────────────────────────

/** Union of every filter any report accepts; each call sends only its own. */
export interface ReportFilterParams {
  compc?: string;
  brnch?: string;
  period?: number | null;
  period_from?: number | null;
  period_to?: number | null;
  /** 'C' = current salary process, 'P' = posted/final. Also 'IN'/'OT' for bank advice, 'A'/'U'/'C' for the employee roster. */
  rtype?: string;
  empcode?: string;
  dept_no?: string;
  desg_cd?: string;
  desg_grp?: string;
  grade_cd?: string;
  emp_status?: string;
  gross_from?: number | null;
  gross_to?: number | null;
  deduction_id?: string;
  trans_id?: string;
  /** Monthly attendance grid — a date range, not a payroll period. */
  from_date?: string;
  to_date?: string;
  /** Staff strength: 'P' = permanent only, 'C' = contract only. */
  staff_type?: string;
  /** Complete Employee Detail: 'A' active, 'L' left, '' both. */
  status?: string;
  /** Department / designation by name (codes repeat across companies). */
  dept_name?: string;
  desg_name?: string;
  cadre?: string;
  sex?: string;
  join_from?: string;
  join_to?: string;
  /** Free-text search: name, code, CNIC, HR code, card or mobile. */
  q?: string;
}

// ── Contractual & Permanent Staff (all-location total strength) ──

export interface StaffStrengthCell {
  permanent: number;
  contract: number;
  total: number;
  salary: number;
}

export interface StaffStrengthReport {
  /** Location columns; `key` is the upper-cased name the cells are keyed by. */
  locations: { key: string; name: string }[];
  rows: {
    department: string;
    cells: Record<string, StaffStrengthCell>;
    total_strength: number;
    total_salary: number;
  }[];
  location_totals: Record<string, StaffStrengthCell>;
  totals: { strength: number; salary: number };
  meta: ReportMetaData;
}

// ── Monthly attendance grid ───────────────────────────────────────
// One row per employee, one column per calendar day, grouped branch →
// department, mirroring the ERP's printed monthly attendance report.

export interface MonthlyAttendanceDay {
  date: string;
  /** Single-letter day of week, as printed in the legacy report. */
  dow: string;
}

export interface MonthlyAttendanceCell {
  /** Printed code: PO, PL, HD, A, R, H or the leave type (CL, ML, EL, OD …). */
  code: string;
  /** "HH:MM" past the shift start on a late day, else "". */
  late_by: string;
  /** "HH:MM" worked, else "". */
  work_hours: string;
  /** YYYY-MM-DD of the out punch (a night shift ends the next day). */
  out_date: string | null;
  shift_start: string;
  is_holiday?: boolean;
  is_morning_late?: boolean;
  in_time: string | null;
  out_time: string | null;
  shift: string;
  is_rest: boolean;
  is_absent: boolean;
  is_late: boolean;
  is_half_day: boolean;
  is_leave: boolean;
  leave_type: string | null;
  remarks: string | null;
}

export interface MonthlyAttendanceRow {
  code: string;
  card_no: string;
  designation: string;
  /** HR_EMP_MASTER.GRADE_CD — printed as "Cadre" on the time sheet. */
  grade: string;
  doj: string;
  /** Last working day (YYYY-MM-DD) of someone who left inside the range; their
   *  days stop there instead of reading Absent for the rest of the month. */
  left_on?: string | null;
  emp_type: string;
  company?: string;
  unit_id?: number | string;
  /** Present-late days (PL). */
  pl_days: number;
  half_days: number;
  /** Deduction days: A / WP = 1, HD = 0.5. */
  ded_days: number;
  day_count: number;
  /** Earned days = days in range − deduction days. */
  e_days: number;
  department: string;
  branch: string;
  employee_name: string;
  days: Record<string, MonthlyAttendanceCell>;
  absent_days: number;
  late_days: number;
  leave_days: number;
  present_days: number;
}

export interface MonthlyAttendanceReport {
  days: MonthlyAttendanceDay[];
  /** One group per branch; the department rides on each row. */
  groups: { branch: string; rows: MonthlyAttendanceRow[] }[];
  meta: ReportMetaData;
}

const buildQuery = (adminCardNo: string, params: ReportFilterParams = {}) => {
  const q = new URLSearchParams({ admin_card_no: adminCardNo });
  for (const [k, v] of Object.entries(params)) {
    // Skip empties so the backend sees "no filter" rather than a blank bind.
    if (v === undefined || v === null || v === "") continue;
    q.set(k, String(v));
  }
  return q.toString();
};

const get = <T,>(path: string, adminCardNo: string, params?: ReportFilterParams) =>
  apiRequest<{ status: string; data: T }>(`/reports/${path}?${buildQuery(adminCardNo, params)}`);

// ── Endpoints ─────────────────────────────────────────────────────

export const fetchReportLookups = (adminCardNo: string, params?: ReportFilterParams) =>
  get<ReportLookups>("lookups", adminCardNo, params);

export const fetchAllowanceDetailReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<PivotReport>("allowance-detail", adminCardNo, params);

export const fetchDeductionDetailReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<PivotReport>("deduction-detail", adminCardNo, params);

export const fetchMonthWiseDeductionReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<PivotReport>("month-wise-deduction", adminCardNo, params);

export const fetchAllowanceReconReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<ReconReport>("allowance-recon", adminCardNo, params);

export const fetchDeductionReconReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<ReconReport>("deduction-recon", adminCardNo, params);

export const fetchBankAdviceReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<BankAdviceReport>("bank-advice", adminCardNo, params);

export const fetchAbsentSuppReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<AbsentSuppReport>("absent-supp", adminCardNo, params);

export const fetchActiveEmployeesReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<ActiveEmployeesReport>("active-employees", adminCardNo, params);

export const fetchCompleteEmployeeReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<CompleteEmployeeReport>("complete-employee-detail", adminCardNo, params);

export const fetchPfDetailReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<PfDetailReport>("pf-detail", adminCardNo, params);

export const fetchStaffStrengthReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<StaffStrengthReport>("staff-strength", adminCardNo, params);

export interface LateReportDay {
  date: string;
  shift_start: string;
  in_time: string;
  out_time: string;
  morning_late: boolean;
  early_out: boolean;
  /** "HH:MM" past the shift start; blank when it cannot be worked out. */
  late_by: string;
}

export interface LateReportRow {
  sr_no: number;
  code: string;
  card_no: string;
  employee_name: string;
  designation: string;
  department: string;
  branch: string;
  late_days: number;
  early_out_days: number;
  late_minutes: number;
  /** Total time late as "HH:MM". */
  late_time: string;
  /** "05-Oct 10:19 (+01:19), 12-Oct out 16:10" */
  late_dates: string;
  dates: LateReportDay[];
  unit_id?: number;
  company?: string;
}

export interface LateReport {
  rows: LateReportRow[];
  meta: ReportMetaData;
}

export const fetchLateReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<LateReport>("late", adminCardNo, params);

export const fetchMonthlyAttendanceReport = (adminCardNo: string, params?: ReportFilterParams) =>
  get<MonthlyAttendanceReport>("monthly-attendance", adminCardNo, params);
