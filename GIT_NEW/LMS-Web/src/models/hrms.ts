export interface HRMSEmployee {
  empcode: string;
  /** Employee code HR uses (R-41, N-83 …) — YDC_EMPCD, YDC only. */
  ydc_empcd?: string | null;
  /** EOBI registration number (HR_EMP_MASTER."EOABI#"), read-only. */
  eobi_no?: string | null;
  name?: string;
  fhname?: string;
  atdtcard?: string;
  sex?: string;
  dtofbrth?: string;
  nicno?: string;
  dtofappt?: string;
  dept_no?: string;
  desg_cd?: string;
  mobile?: string;
  email?: string;
  address?: string;
  unit_id?: number;
  status?: string;
  hr_admin?: string;
  rpt_officer?: string;
  marstat?: string;
  grade_cd?: string;
  religion?: string;
  // HOD1/HOD2 hold the approver's MOBILE NUMBER (see HOD1_MNO on a leave
  // application), supplied as a string by the employee picker.
  hod1?: number | string | null;
  hod2?: number | string | null;
  hod3?: number | string | null;
  basic?: number;
  gross?: number;
  shift?: string;
  w_hour?: number;
  bldgrp?: string;
  location?: string;
  /** Date HR moved the employee to their current branch, as YYYY-MM-DD. */
  transfer_date?: string;
  /** Last working day of a Left employee, YYYY-MM-DD (DTOFRESIGN). */
  dtofresign?: string;
  user_paswd?: string;
  track_location?: string;
  track_location_hr?: number;
  // Extended profile fields
  emp_status?: string;
  ntn?: string;
  bnkcode?: string;
  brncode?: string;
  bnkacct?: string;
  qfication?: string;
  qual_detail?: string;
  dtofconfirm?: string;
  /** Probation months, HR_EMP_MASTER.PROBATION ("0006" from the API, "6" from the form). */
  probation?: string;
  /** Provident Fund member: "Y" / "N" (HR_EMP_MASTER.PF_IND). */
  pf_ind?: string;
  /** PF membership start, YYYY-MM-DD (HR_EMP_MASTER.PF_MEM_DT). */
  pf_mem_dt?: string;
  sal_gross?: number;   // view-only (HR_EMP_MASTER_SAL latest period)
  sal_basic?: number;   // view-only
}

export interface HRMSEmployeeCreate {
  name: string;
  fhname?: string;
  atdtcard?: string;
  sex?: string;
  dtofbrth?: string;
  nicno?: string;
  dtofappt?: string;
  dept_no?: string;
  desg_cd?: string;
  mobile?: string;
  email?: string;
  address?: string;
  unit_id?: number;
  status?: string;
  user_paswd?: string;
  hr_admin?: string;
  rpt_officer?: string;
  marstat?: string;
  grade_cd?: string;
  /** EOBI registration number — HR_EMP_MASTER."EOABI#". */
  eobi_no?: string;
  religion?: string;
  // HOD1/HOD2 hold the approver's MOBILE NUMBER (see HOD1_MNO on a leave
  // application), supplied as a string by the employee picker.
  hod1?: number | string | null;
  hod2?: number | string | null;
  hod3?: number | string | null;
  basic?: number;
  gross?: number;
  shift?: string;
  w_hour?: number;
  bldgrp?: string;
  location?: string;
  /** Date HR moved the employee to their current branch, as YYYY-MM-DD. */
  transfer_date?: string;
  track_location?: string;
  track_location_hr?: number;
  // Extended profile fields
  emp_status?: string;
  ntn?: string;
  bnkcode?: string;
  brncode?: string;
  bnkacct?: string;
  qfication?: string;
  qual_detail?: string;
  dtofconfirm?: string;
  /** Probation months, HR_EMP_MASTER.PROBATION ("0006" from the API, "6" from the form). */
  probation?: string;
  /** Provident Fund member: "Y" / "N" (HR_EMP_MASTER.PF_IND). */
  pf_ind?: string;
  /** PF membership start, YYYY-MM-DD (HR_EMP_MASTER.PF_MEM_DT). */
  pf_mem_dt?: string;
  /** Last working day of a Left employee, YYYY-MM-DD (HR_EMP_MASTER.DTOFRESIGN).
   *  The salary run pays a leaver for the days up to and including it. */
  dtofresign?: string;
}

export interface HRDashboardStats {
  total_employees: number;
  present_today: number;
  absent_today: number;
  late_today: number;
  incomplete_today: number;
  on_leave_today: number;
  recent_hires: number;
  department_breakdown: DepartmentStat[];
  yesterday_present?: number;
  yesterday_absent?: number;
  yesterday_on_leave?: number;
  upcoming_birthdays?: UpcomingBirthday[];
  upcoming_anniversaries?: UpcomingAnniversary[];
  upcoming_leaves?: UpcomingLeave[];
  shift_wise?: ShiftStat[];
  top_reasons?: AbsenceReason[];
  turnover_ytd?: number;
}

export interface DepartmentStat {
  department: string;
  total: number;
  present: number;
}

export interface UpcomingBirthday {
  name: string;
  date: string;
  dept: string;
  days_until: number;
}

export interface UpcomingAnniversary {
  name: string;
  date: string;
  years: number;
  dept: string;
  days_until: number;
}

export interface UpcomingLeave {
  name: string;
  from_date: string;
  to_date: string;
  leave_type: number;
  status: string;
  days: number;
  dept: string;
}

export interface ShiftStat {
  shift: string;
  present: number;
  total: number;
  pct: number;
}

export interface AbsenceReason {
  reason: string;
  count: number;
}

export interface HRAnalyticsKpi {
  late_logins: number;
  early_logins: number;
  overtime_hours: number;
  unapproved_leaves: number;
  avg_work_hrs: number;
  attendance_pct: number;
}

export interface DailyAttendance {
  day: string;
  on_time: number;
  late: number;
  absent: number;
}

export interface MonthlyAttendance {
  month: string;
  available: number;
  overtime: number;
  on_leave: number;
  late_clockin: number;
  absent: number;
  attendance_pct: number;
  absenteeism_rate: number;
}

export interface HRAnalytics {
  kpis: HRAnalyticsKpi;
  daily_attendance: DailyAttendance[];
  monthly_attendance: MonthlyAttendance[];
}

export interface HRMSSearchResult {
  empcode: string;
  /** Employee code HR uses (R-41, N-83 …) — YDC_EMPCD, YDC only. */
  ydc_empcd?: string | null;
  name?: string;
  fhname?: string;
  atdtcard?: string;
  dept_no?: string;
  desg_cd?: string;
  mobile?: string;
  email?: string;
  status?: string;
  hr_admin?: string;
  unit_id?: number;
  card_no?: string;
  sex?: string;
  location?: string;
  track_location?: string;
  track_location_hr?: number;
}
