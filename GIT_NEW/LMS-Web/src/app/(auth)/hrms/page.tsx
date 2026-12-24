"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  useHRMSController,
  AttendanceDateRange,
} from "@/controllers/useHRMSController";
import { HRMSEmployeeCreate, HRMSSearchResult } from "@/models/hrms";
import { CADRE_CODES } from "@/lib/cadre";
import { AttendanceRecord } from "@/models/attendance";
import { printTimesheetWindow } from "@/lib/printTimesheet";
import { printTablePdf } from "@/lib/printTable";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { Alert } from "@/components/ui/Alert";
import { Spinner } from "@/components/ui/Spinner";
import { Badge } from "@/components/ui/Badge";
import { formatDate, formatNumber, toLocalYmd } from "@/lib/utils";
import {
  Users,
  Search,
  UserPlus,
  Edit3,
  ArrowLeft,
  Save,
  X,
  Clock,
  BarChart2,
  Download,
  Printer,
  Timer,
  AlertTriangle,
  Calendar,
  CalendarPlus,
  MapPin,
  Settings,
  Navigation,
  FileText,
  IdCard,
  KeyRound,
} from "lucide-react";
import { updateLocationTracking, getEmployeeCard, resetEmployeePassword, type EmployeeCard } from "@/services/hrmsService";
import { fetchHodOptions } from "@/services/leaveService";
import { fetchUiConfig, DEFAULT_UI_CONFIG, type UiConfig } from "@/services/uiConfigService";
import type { HodOption } from "@/models/leave";

/**
 * HOD values compare on the last 10 digits: MOBILE# may carry a leading 0, +92,
 * spaces or a line break, while HOD1/HOD2 (NUMBER) store the bare 10 digits.
 */
const hodKey = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);
import { LocationPanel } from "./LocationPanel";
import { SetupPanel } from "./SetupPanel";
import { DynamicSelect } from "@/components/ui/DynamicSelect";
import { EmployeeDocuments } from "./EmployeeDocuments";
import { EmployeePhoto } from "./EmployeePhoto";
import { EmployeeIDCard } from "./EmployeeIDCard";
import { AttendancePanel } from "./AttendancePanel";
import { LeaveAllocationPanel } from "./LeaveAllocationPanel";
import { CompanyRequired, useAllCompanies } from "@/components/layout/CompanyRequired";
import { DutyRosterPanel, type RosterEmployee } from "./DutyRosterPanel";
import {
  fetchDepartments, fetchDesignations,
  fetchBloodGroups, fetchCadre, fetchUnits, fetchReligions, fetchReportingOfficers,
  fetchEmpStatuses, fetchBanks, fetchBankBranches, fetchQualifications, fetchLocations,
  addDepartment, addBloodGroup, addCadre,
  type Department, type Designation, type BloodGroup, type Cadre, type Unit,
  type Religion, type ReportingOfficer, type Location,
  type EmpStatus, type Bank, type BankBranch, type Qualification,
} from "@/services/referenceService";

// ──────────────────────────────────────────────
// Types & constants
// ──────────────────────────────────────────────

type View = "list" | "register" | "edit" | "report" | "roster";

/** Departments not shown anywhere in HRMS — mirrors HRMS_HIDDEN_DEPTS on the backend. */
const HRMS_HIDDEN_DEPTS = ["MD SECRETARIAT"];

type StatusTab = "" | "A" | "L";

// Two statuses only. A Left employee keeps their record and history but cannot
// log in, mark attendance or be location-tracked; the backend enforces all
// three. The retired "Inactive" ('I'/'D') rows are shown under Left.
const STATUS_TABS: { value: StatusTab; label: string }[] = [
  { value: "", label: "All" },
  { value: "A", label: "Active" },
  { value: "L", label: "Left" },
];

const EMPTY_FORM: HRMSEmployeeCreate = {
  name: "",
  fhname: "",
  atdtcard: "",
  sex: "",
  dtofbrth: "",
  nicno: "",
  dtofappt: "",
  dept_no: "",
  desg_cd: "",
  mobile: "",
  email: "",
  address: "",
  unit_id: 1,
  status: "A",
  user_paswd: "",
  hr_admin: "N",
  rpt_officer: "",
  marstat: "",
  religion: "",
  basic: undefined,
  gross: undefined,
  w_hour: undefined,
  bldgrp: "",
  location: "",
  transfer_date: "",
  dtofresign: "",
  // Extended profile fields
  emp_status: "",
  ntn: "",
  bnkcode: "",
  brncode: "",
  bnkacct: "",
  qfication: "",
  qual_detail: "",
  dtofconfirm: "",
  probation: "",
  pf_ind: "N",
  pf_mem_dt: "",
};

/** Department name as a comparison key. */
function deptKey(v: string | number | null | undefined): string {
  return String(v ?? "").trim().toUpperCase();
}

/**
 * The directory rows carry the department *name* in dept_no (the list API
 * resolves it), and HR_DEPT.DEPT_NO is only unique within a company, so the
 * filter works on the name. A numeric dept_no (older API) is resolved through
 * the reference list first.
 */
function employeeDeptName(deptNo: string | number | undefined, depts: { dept_no: number; dept_name: string }[]): string {
  const text = String(deptNo ?? "").trim();
  if (!text) return "";
  if (/^\d+$/.test(text)) return depts.find((d) => d.dept_no === Number(text))?.dept_name || text;
  return text;
}

// Employee directory rows drawn per page.
const EMP_PAGE_SIZE = 100;

/** Cadre choices; an older code still on the record (e.g. "WR", "DGM") is kept
 *  as an option so opening and saving the form never changes it silently. */
function cadreOptions(current?: string | null) {
  const cur = String(current ?? "").trim();
  const opts = CADRE_CODES.map((c) => ({ value: c, label: c }));
  if (cur && !CADRE_CODES.includes(cur)) opts.push({ value: cur, label: `${cur} (current — not in list)` });
  return opts;
}

// Probation period choices for the register / edit form (months).
const PROBATION_OPTIONS = [
  { value: "", label: "Select" },
  ...Array.from({ length: 25 }, (_, i) => ({ value: String(i), label: i === 1 ? "1 month" : `${i} months` })),
];

/** 'YYYY-MM-DD' + n months, clamped to the month's last day (31-Jan + 1 → 28/29-Feb). */
function addMonthsYmd(ymd: string, months: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1 + months;
  const d = Number(m[3]);
  const ty = y + Math.floor(mo / 12);
  const tm = ((mo % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${ty}-${pad(tm + 1)}-${pad(Math.min(d, last))}`;
}

// Format an NIC as 4XXXX-XXXXXXX-X (5 digits - 7 digits - 1 digit).
function formatNIC(v: string): string {
  const d = (v || "").replace(/\D/g, "").slice(0, 13);
  const p1 = d.slice(0, 5), p2 = d.slice(5, 12), p3 = d.slice(12, 13);
  let out = p1;
  if (p2) out += "-" + p2;
  if (p3) out += "-" + p3;
  return out;
}

// Codes come back from Oracle in whatever shape the column holds (blank-padded,
// zero-padded, numeric). The LOVs match option values by exact string, so map a
// saved code onto the matching option before it goes into the form — otherwise
// the field just renders blank when HR reopens the employee.
function matchCode(
  raw: string | number | undefined | null,
  options: { value: string }[],
): string {
  const v = String(raw ?? "").trim();
  if (!v) return "";
  const exact = options.find((o) => o.value === v);
  if (exact) return exact.value;
  const loose = options.find(
    (o) => o.value.trim().replace(/^0+(?=\d)/, "") === v.replace(/^0+(?=\d)/, ""),
  );
  return loose ? loose.value : v;
}

// ── Filter state for employee list ──────────────────────────────
type EmpFilter = { dept: string; gender: string; status: string; location: string };

const sexOptions = [
  { value: "", label: "Select" },
  { value: "M", label: "Male" },
  { value: "F", label: "Female" },
];

const statusOptions = [
  { value: "A", label: "Active" },
  { value: "L", label: "Left" },
];

/**
 * Bind any stored status to one of the two options above.
 *
 * The API normalises this too, but a <select> whose value matches no <option>
 * shows the FIRST option while still holding the original value — so a legacy
 * 'D'/'I' row displayed "Active" and saved as Left the moment anything was
 * saved. Never let the form hold a value the dropdown cannot show.
 */
/** Today as YYYY-MM-DD in the browser's own time zone. */
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const toStatusOption = (raw?: string) =>
  String(raw ?? "").trim().toUpperCase() === "L" ||
  ["D", "I"].includes(String(raw ?? "").trim().toUpperCase())
    ? "L"
    : "A";

const hrAdminOptions = [
  { value: "N", label: "No" },
  { value: "Y", label: "Yes" },
];

const marstatOptions = [
  { value: "", label: "Select" },
  { value: "S", label: "Single" },
  { value: "M", label: "Married" },
  { value: "W", label: "Widowed" },
  { value: "D", label: "Divorced" },
];

// The YDC ERP stores religion and marital status as numbers. Its schema has no
// lookup table; the meanings below are what its data shows (Hindu names under
// 2, Christian under 3; marital 2 is the older, married-with-spouse group).
// Offering the text codes there wrote "ISLM" / "M" over the ERP's values.
const numericMarstatOptions = [
  { value: "", label: "Select" },
  { value: "1", label: "Single" },
  { value: "2", label: "Married" },
];
const numericReligionOptions = [
  { value: "", label: "Select religion" },
  { value: "1", label: "Islam" },
  { value: "2", label: "Hindu" },
  { value: "3", label: "Christian" },
];

// ──────────────────────────────────────────────
// Date range presets
// ──────────────────────────────────────────────

function todayStr() {
  return toLocalYmd(new Date());
}

function getPreset(preset: string): AttendanceDateRange {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = today.getMonth();
  const dd = today.getDate();

  switch (preset) {
    case "today":
      return { from: todayStr(), to: todayStr() };
    case "week": {
      const day = today.getDay();
      const mon = new Date(today);
      mon.setDate(dd - ((day + 6) % 7));
      return { from: toLocalYmd(mon), to: todayStr() };
    }
    case "month":
      return {
        from: toLocalYmd(new Date(yyyy, mm, 1)),
        to: todayStr(),
      };
    case "paycycle": {
      // 26th of previous month → 25th of current month
      const from = new Date(yyyy, mm - 1, 26);
      const to = new Date(yyyy, mm, 25);
      return {
        from: toLocalYmd(from),
        to: toLocalYmd(to),
      };
    }
    default:
      return {
        from: toLocalYmd(new Date(yyyy, mm, 1)),
        to: todayStr(),
      };
  }
}

// ──────────────────────────────────────────────
// Download helpers
// ──────────────────────────────────────────────

function downloadCSV(
  records: AttendanceRecord[],
  empName: string,
  from: string,
  to: string,
) {
  const headers = [
    "Date",
    "Day",
    "In Time",
    "Out Time",
    "Working Hrs",
    "Late",
    "Half Day",
    "Status",
    "Remarks",
  ];
  const rows = records.map((r) => [
    r.roster_date,
    r.day_name || "",
    r.in_time || "",
    r.out_time || "",
    `${r.w_hrs ?? 0}h ${r.w_mnt ?? 0}m`,
    r.is_late ? "Late" : "",
    r.is_half_day ? "Half Day" : "",
    r.status || "",
    r.remarks || r.roster_remarks || "",
  ]);

  const csv = [headers, ...rows]
    .map((row) =>
      row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","),
    )
    .join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `attendance_${empName.replace(/\s+/g, "_")}_${from}_${to}.csv`;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 150);
}

function printReport() {
  window.print();
}

// ──────────────────────────────────────────────
// Employee directory CSV export
// ──────────────────────────────────────────────

function downloadEmployeesCSV(
  employees: HRMSSearchResult[],
  depts: Department[],
  desigs: Designation[],
) {
  const deptName = (no?: string) =>
    depts.find((d) => d.dept_no === Number(no))?.dept_name || no || "";
  const desigName = (cd?: string) =>
    desigs.find((d) => String(d.desg_cd) === String(cd))?.desg_desc || cd || "";
  const sexLabel = (s?: string) => (s === "M" ? "Male" : s === "F" ? "Female" : s || "");
  const statusText = (s?: string) =>
    ({ A: "Active", I: "Left", D: "Left", L: "Left" }[s || ""] || s || "");

  const headers = [
    "Employee Code", "Name", "Father/Husband Name", "Card No", "Attendance Card",
    "Department", "Designation", "Mobile", "Email", "Gender", "Status",
  ];
  const rows = employees.map((e) => [
    e.ydc_empcd || "", e.name || "", e.fhname || "", e.card_no || "", e.atdtcard || "",
    deptName(e.dept_no), desigName(e.desg_cd), e.mobile || "", e.email || "",
    sexLabel(e.sex), statusText(e.status),
  ]);

  const csv = [headers, ...rows]
    .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\n");

  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `employees_${todayStr()}.csv`;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 150);
}

function downloadEmployeesPDF(
  employees: HRMSSearchResult[],
  depts: Department[],
  desigs: Designation[],
  companyName?: string,
) {
  const deptName = (no?: string) =>
    depts.find((d) => d.dept_no === Number(no))?.dept_name || no || "";
  const desigName = (cd?: string) =>
    desigs.find((d) => String(d.desg_cd) === String(cd))?.desg_desc || cd || "";
  const sexLabel = (s?: string) => (s === "M" ? "Male" : s === "F" ? "Female" : s || "");
  const statusText = (s?: string) =>
    ({ A: "Active", I: "Left", D: "Left", L: "Left" }[s || ""] || s || "");

  printTablePdf({
    companyName,
    title: "Employee Directory",
    meta: `${employees.length} employee${employees.length === 1 ? "" : "s"}`,
    landscape: true,
    columns: ["Code", "Name", "Father/Husband", "Card No", "Att. Card", "Department", "Designation", "Mobile", "Email", "Gender", "Status"],
    rows: employees.map((e) => [
      e.ydc_empcd || "", e.name || "", e.fhname || "", e.card_no || "", e.atdtcard || "",
      deptName(e.dept_no), desigName(e.desg_cd), e.mobile || "", e.email || "",
      sexLabel(e.sex), statusText(e.status),
    ]),
  });
}

// ──────────────────────────────────────────────
// Status badge
// ──────────────────────────────────────────────

function StatusBadge({ status }: { status?: string }) {
  // The retired codes share the Left styling — two badges both reading "Left"
  // in different colours would look like two different things.
  const map: Record<string, string> = {
    A: "bg-emerald-50 text-emerald-700",
    I: "bg-red-50 text-red-600",
    D: "bg-red-50 text-red-600",
    L: "bg-red-50 text-red-600",
  };
  const label: Record<string, string> = {
    A: "Active",
    // Retired codes, still present on rows that predate the two-status rule.
    I: "Left",
    D: "Left",
    L: "Left",
  };
  const cls = map[status || ""] || "bg-gray-100 text-gray-500";
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${cls}`}
    >
      {label[status || ""] || status || "-"}
    </span>
  );
}

// ──────────────────────────────────────────────
// Main page
// ──────────────────────────────────────────────

export default function HRMSPage() {
  const { user, activeCompany, activeBranch } = useAuth();
  const allCompaniesSelected = useAllCompanies();
  const ctrl = useHRMSController();

  const [section, setSection] = useState<"employees" | "locations" | "setup" | "attendance" | "leave">("employees");

  // Honor a ?section= query param (e.g. from the HR dashboard's Quick Actions)
  // so links can land directly on the right tab instead of always the employee list.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const s = new URLSearchParams(window.location.search).get("section");
    if (s === "attendance" || s === "locations" || s === "setup" || s === "employees" || s === "leave") {
      setSection(s);
    }
  }, []);

  const [locationFocusCard, setLocationFocusCard] = useState<string | undefined>();
  const [view, setView] = useState<View>("list");
  // Opens on Active employees; All and Left are one click away.
  const [activeTab, setActiveTab] = useState<StatusTab>("A");
  const [localQuery, setLocalQuery] = useState("");
  const [form, setForm] = useState<HRMSEmployeeCreate>({ ...EMPTY_FORM });
  const [reportRange, setReportRange] = useState<AttendanceDateRange>(getPreset("month"));
  const [empFilter, setEmpFilter] = useState<EmpFilter>({ dept: "", gender: "", status: "", location: "" });
  // The directory is no longer capped at 2000 rows, so it is drawn a page at a
  // time; CSV/PDF still export every matching employee.
  const [empPage, setEmpPage] = useState(0);
  const [cardData, setCardData] = useState<EmployeeCard | null>(null);
  const [rosterEmp, setRosterEmp] = useState<RosterEmployee | null>(null);

  // Reference data
  const [refDepts,  setRefDepts]  = useState<Department[]>([]);
  const [refDesigs, setRefDesigs] = useState<Designation[]>([]);
  const [refBG,     setRefBG]     = useState<BloodGroup[]>([]);
  const [refCadre,  setRefCadre]  = useState<Cadre[]>([]);
  const [refUnits,      setRefUnits]      = useState<Unit[]>([]);
  const [refReligions,  setRefReligions]  = useState<Religion[]>([]);
  const [refRptOfficers,setRefRptOfficers]= useState<ReportingOfficer[]>([]);
  const [refEmpStatuses,setRefEmpStatuses]= useState<EmpStatus[]>([]);
  const [refBanks,      setRefBanks]      = useState<Bank[]>([]);
  const [refBankBranches,setRefBankBranches]= useState<BankBranch[]>([]);
  const [refQuals,      setRefQuals]      = useState<Qualification[]>([]);
  const [refLocations,  setRefLocations]  = useState<Location[]>([]);
  // HOD 1 / HOD 2 pick an employee of the selected company; the stored value
  // is that person's mobile number (what EMPLOYEE.HOD1/HOD2 hold).
  const [refHods, setRefHods] = useState<HodOption[]>([]);
  // Tenant switches (YDC: HOD 1 optional, pickers list the whole schema).
  const [uiConfig, setUiConfig] = useState<UiConfig>(DEFAULT_UI_CONFIG);
  useEffect(() => { fetchUiConfig().then(setUiConfig); }, []);
  const allCompanyPickers = uiConfig.approver_picker_scope === "all";
  // Which employee the edit form currently holds, so it is filled exactly once
  // per employee instead of whenever a field happens to be empty.
  const [populatedFor, setPopulatedFor] = useState<string | null>(null);
  // The branch the employee was loaded with. Comparing against it is what tells
  // us HR is transferring them, rather than just re-saving the same record.
  const [originalLocation, setOriginalLocation] = useState<string>("");
  // Status the record had when loaded: the last working day is required only
  // when this save is what moves an Active employee to Left.
  const [originalStatus, setOriginalStatus] = useState<string>("");
  const [resettingPw, setResettingPw] = useState(false);
  const [pwMessage, setPwMessage] = useState<string | null>(null);

  // Reference data — refetched when the selected company/branch changes so
  // employee-register/edit dropdowns only show options for the active scope.
  // Units, locations and religions stay global on purpose.
  useEffect(() => {
    const c = activeCompany || undefined;
    const b = activeBranch || undefined;
    Promise.all([
      fetchDepartments(c, b), fetchDesignations(undefined, c, b),
      fetchBloodGroups(c, b), fetchCadre(c, b), fetchUnits(),
      fetchReligions(),
      fetchEmpStatuses(c), fetchBanks(c), fetchQualifications(c),
      fetchLocations(c),
    ]).then(([d, des, bg, ca, u, rel, est, bk, ql, loc]) => {
      // MD Secretariat is kept out of HRMS (payroll still shows it); the
      // backend already drops its employees, this drops it from the pickers.
      setRefDepts(d.items.filter((x) => !HRMS_HIDDEN_DEPTS.includes(String(x.dept_name ?? "").trim().toUpperCase())));
      setRefDesigs(des.items);
      setRefBG(bg.items);
      setRefCadre(ca.items);
      setRefUnits(u.items);
      setRefReligions(rel.items);
      setRefEmpStatuses(est.items);
      setRefBanks(bk.items);
      setRefQuals(ql.items);
      setRefLocations(loc.items);
    }).catch(console.error);
  }, [activeCompany, activeBranch]);

  // HOD 1/2 and Reporting Officer must be from the employee's own company, but
  // may be in any of its branches. So these lists are keyed on the company of
  // the record being edited (not the sidebar branch), and are left empty when
  // no company is known rather than showing everyone. A tenant configured with
  // approver_picker_scope "all" (YDC) gets every employee instead; the backend
  // ignores the company then, so the lists load even without one.
  const pickerCompany =
    form.unit_id != null && String(form.unit_id) !== "" ? String(form.unit_id) : (activeCompany || "");
  useEffect(() => {
    if (!pickerCompany && !allCompanyPickers) {
      setRefHods([]);
      setRefRptOfficers([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      fetchReportingOfficers(pickerCompany).catch(() => ({ items: [] as ReportingOfficer[] })),
      user?.card_no
        ? fetchHodOptions(user.card_no, pickerCompany).catch(() => ({ items: [] as HodOption[] }))
        : Promise.resolve({ items: [] as HodOption[] }),
    ]).then(([rpt, hods]) => {
      if (cancelled) return;
      setRefRptOfficers(rpt.items);
      setRefHods(hods.items);
    });
    return () => { cancelled = true; };
  }, [pickerCompany, allCompanyPickers, user?.card_no]);

  // ---- Populate the edit form once per employee ----
  //
  // This used to run during render whenever `form.name === ""`, which caused two
  // bugs: clearing the Name box re-triggered it and the old values sprang back,
  // and opening a second employee left the first one's data in the form (the
  // guard was false because the name was still filled), so a save wrote one
  // employee's details onto another. Keying on the loaded empcode fixes both.
  useEffect(() => {
    const e = ctrl.selectedEmployee;
    if (view !== "edit" || !e?.empcode) return;
    if (populatedFor === e.empcode) return;
    setPopulatedFor(e.empcode);
    setOriginalLocation(e.location != null ? String(e.location) : "");
    setOriginalStatus(toStatusOption(e.status));
    setForm({
      name: e.name || "",
      fhname: e.fhname || "",
      atdtcard: e.atdtcard || "",
      sex: e.sex || "",
      dtofbrth: e.dtofbrth || "",
      nicno: e.nicno || "",
      dtofappt: e.dtofappt || "",
      dept_no: e.dept_no != null ? String(e.dept_no) : "",
      desg_cd: e.desg_cd != null ? String(e.desg_cd) : "",
      mobile: e.mobile || "",
      email: e.email || "",
      address: e.address || "",
      unit_id: e.unit_id ?? 1,
      // LOCATION/DEPT_NO/DESG_CD are numeric columns in Oracle, so the API can
      // return them as numbers; the form and the API contract both want strings.
      location: e.location != null ? String(e.location) : "",
      // TRANSFER_DATE is a DATE column; an <input type="date"> silently blanks
      // on anything but YYYY-MM-DD, so trim a time component if one comes back.
      transfer_date: String(e.transfer_date || "").slice(0, 10),
      dtofresign: String(e.dtofresign || "").slice(0, 10),
      status: toStatusOption(e.status),
      user_paswd: e.user_paswd || "",
      hr_admin: e.hr_admin || "N",
      rpt_officer: e.rpt_officer || "",
      marstat: e.marstat || "",
      religion: e.religion || "",
      basic: e.basic ?? undefined,
      gross: e.gross ?? undefined,
      w_hour: e.w_hour ?? undefined,
      bldgrp: e.bldgrp || "",
      grade_cd: e.grade_cd || "",
      eobi_no: e.eobi_no || "",
      shift: e.shift || "",
      hod1: e.hod1 ?? undefined,
      hod2: e.hod2 ?? undefined,
      hod3: e.hod3 ?? undefined,
      track_location: e.track_location || "N",
      track_location_hr: e.track_location_hr ?? 2,
      // Extended profile fields
      emp_status: e.emp_status || "",
      ntn: e.ntn || "",
      bnkcode: e.bnkcode || "",
      brncode: e.brncode || "",
      bnkacct: e.bnkacct || "",
      qfication: e.qfication || "",
      qual_detail: e.qual_detail || "",
      dtofconfirm: e.dtofconfirm || "",
      // Stored as '0006'; the dropdown uses plain month counts.
      probation: e.probation != null && String(e.probation).trim() !== "" && Number.isFinite(Number(e.probation))
        ? String(Number(e.probation)) : "",
      pf_ind: e.pf_ind === "Y" ? "Y" : "N",
      pf_mem_dt: e.pf_mem_dt || "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, ctrl.selectedEmployee, populatedFor]);

  // Bank branches depend on the selected bank.
  useEffect(() => {
    if (!form.bnkcode) { setRefBankBranches([]); return; }
    fetchBankBranches(form.bnkcode).then((r) => setRefBankBranches(r.items)).catch(console.error);
  }, [form.bnkcode]);

  // Load employees on mount and when tab changes
  useEffect(() => {
    if (user?.hr_admin) {
      ctrl.loadEmployees(activeTab || undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, user?.hr_admin]);

  // Access check
  if (!user?.hr_admin) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <Users className="h-12 w-12 text-gray-300 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-gray-900">Access Denied</h2>
          <p className="text-gray-500 mt-2">
            You don&apos;t have HR admin privileges.
          </p>
        </div>
      </div>
    );
  }

  // ── Shared section nav ──────────────────────────────────
  const SectionNav = () => {
    const tabs = [
      { id: "employees" as const,   icon: Users,     label: "Employees" },
      { id: "attendance" as const,  icon: Clock,     label: "Attendance" },
      { id: "leave" as const,       icon: CalendarPlus, label: "Leave Allocation" },
      { id: "locations" as const,   icon: MapPin,    label: "Locations" },
      { id: "setup" as const,       icon: Settings,  label: "Setup" },
    ];
    return (
      <div className="flex flex-wrap gap-1 p-1 bg-gray-100 rounded-xl mb-6 w-fit">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setSection(t.id)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              section === t.id
                ? "bg-white text-indigo-700 shadow-sm"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <t.icon className="h-4 w-4 inline mr-1.5 -mt-0.5" />
            {t.label}
          </button>
        ))}
      </div>
    );
  };

  // ---- Non-employee sections early return ----
  if (section === "locations") {
    return (
      <div className="animate-fade-in">
        <SectionNav />
        <LocationPanel adminCardNo={user.card_no} focusCardNo={locationFocusCard} />
      </div>
    );
  }
  if (section === "leave") {
    return (
      <div className="animate-fade-in">
        <SectionNav />
        <CompanyRequired what="Leave allocation"><LeaveAllocationPanel adminCardNo={user.card_no} /></CompanyRequired>
      </div>
    );
  }
  if (section === "setup") {
    return (
      <div className="animate-fade-in">
        <SectionNav />
        {/* Setup has its own company / branch picker, so "All Companies" is fine here. */}
        <SetupPanel adminCardNo={user.card_no} />
      </div>
    );
  }

  if (section === "attendance") {
    return (
      <div className="animate-fade-in">
        <SectionNav />
        <AttendancePanel adminCardNo={user.card_no} />
      </div>
    );
  }

  // ---- Navigation helpers ----

  function viewLocation(cardNo: string) {
    setLocationFocusCard(cardNo || undefined);
    setSection("locations");
  }

  function goList() {
    ctrl.clearSelection();
    ctrl.clearReportEmployee();
    ctrl.clearMessages();
    setLocalQuery("");
    ctrl.filterByQuery("");
    // Drop the loaded employee entirely — leaving it behind is what used to
    // carry one employee's details into the next one's form.
    setForm({ ...EMPTY_FORM });
    setPopulatedFor(null);
    setOriginalLocation("");
    setOriginalStatus("");
    setPwMessage(null);
    setView("list");
  }

  function startRegister() {
    // An employee belongs to one company, taken from the top bar.
    if (allCompaniesSelected) {
      alert("Select a company in the top bar before registering an employee.");
      return;
    }
    // Default Company/Unit to the active company, and Branch to the active
    // branch. When "All Branches" is selected (activeBranch empty), the branch
    // is left blank so HR picks it from the LOV.
    setForm({
      ...EMPTY_FORM,
      user_paswd: "abcd1234",
      unit_id: activeCompany ? (parseInt(activeCompany) || 1) : 1,
      location: activeBranch || "",
    });
    setPopulatedFor(null);
    ctrl.clearMessages();
    setView("register");
  }

  function startEdit(empcode: string) {
    ctrl.clearMessages();
    setPwMessage(null);
    // Blank the form first: the effect below refills it from the employee that
    // finishes loading, and this guarantees nothing of the previous one shows
    // in the meantime.
    setForm({ ...EMPTY_FORM });
    setPopulatedFor(null);
    setOriginalLocation("");
    setOriginalStatus("");
    ctrl.loadEmployee(empcode).then(() => setView("edit"));
  }

  async function openCard(empcode: string) {
    if (!user) return;
    try {
      const card = await getEmployeeCard(empcode, user.card_no);
      setCardData(card);
    } catch (e) {
      console.error("Failed to load ID card", e);
    }
  }

  function startReport(emp: HRMSSearchResult) {
    ctrl.clearMessages();
    setReportRange(getPreset("month"));
    setView("report");
    ctrl.loadAttendanceReport(
      emp,
      ...(Object.values(getPreset("month")) as [string, string]),
    );
  }

  function startRoster(emp: HRMSSearchResult) {
    setRosterEmp({
      cardNo: emp.card_no || emp.atdtcard || emp.empcode,
      name: emp.name,
      designation: refDesigs.find((d) => String(d.desg_cd) === String(emp.desg_cd))?.desg_desc,
      department: employeeDeptName(emp.dept_no, refDepts) || undefined,
      status: emp.status,
    });
    setView("roster");
  }


  async function resetPassword() {
    if (!ctrl.selectedEmployee) return;
    const typed = (form.user_paswd || "").trim();
    const label = typed
      ? "Set this employee's login password to the Initial Password shown here?"
      : "Reset this employee's login password to the initial one on file?";
    if (!window.confirm(label)) return;
    setResettingPw(true);
    ctrl.clearMessages();
    try {
      const res = await resetEmployeePassword(
        ctrl.selectedEmployee.empcode,
        user!.card_no,
        typed || undefined,
      );
      setPwMessage(res.message);
    } catch (e) {
      setPwMessage(e instanceof Error ? e.message : "Failed to reset the password");
    } finally {
      setResettingPw(false);
    }
  }

  function updateField(
    field: keyof HRMSEmployeeCreate,
    // null is meaningful for the HOD pickers: it clears the approver, where
    // undefined would just leave the stored value alone.
    value: string | number | undefined | null,
  ) {
    setForm((prev) => {
      if (field === "gross") {
        const gross = value == null || value === "" ? undefined : Number(value);
        return {
          ...prev,
          gross: gross !== undefined && Number.isFinite(gross) ? gross : undefined,
          basic: gross !== undefined && Number.isFinite(gross) ? gross / 1.55 : undefined,
        };
      }
      return { ...prev, [field]: value };
    });
  }

  /** Fields HR must fill in before an employee can be saved. Branch/Location is
   *  required because without it the employee won't appear under any branch
   *  (and won't be counted in that branch's attendance); the rest are needed
   *  downstream by payroll, ID cards and statutory reports. Gross is only
   *  checked when this admin is allowed to edit salary — it's read-only
   *  otherwise, so they'd have no way to supply it. */
  function missingRequired(): string | null {
    if (!form.name.trim()) return "Full Name";
    if (!(form.mobile || "").trim()) return "Mobile Number";
    {
      const digits = (form.mobile || "").replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 11) {
        return "a valid Mobile Number (10 or 11 digits)";
      }
    }
    if (!form.dtofbrth) return "Date of Birth";
    if (!form.nicno?.trim()) return "NIC Number";
    if (!form.dtofappt) return "Date of Appointment";
    if (!form.dept_no) return "Department";
    if (!form.desg_cd) return "Designation";
    if (!form.location) return "Branch / Location";
    // Same condition the Transfer Date field renders on, computed here rather
    // than read from render scope so the validator stands on its own.
    const movingBranch =
      view === "edit" && !!originalLocation && String(form.location ?? "") !== originalLocation;
    if (movingBranch && !form.transfer_date) return "Transfer Date (the branch has changed)";
    if (view === "edit" && form.status === "L" && originalStatus === "A" && !form.dtofresign)
      return "Last Working Day (the employee is being marked Left)";
    if (form.dtofresign && form.dtofresign > todayYmd()) return "a Last Working Day that is not in the future";
    // Without HOD 1 the employee's leave has no first approver and would sit
    // unapproved forever. Optional only where the tenant config says so (YDC).
    if (uiConfig.hod1_required && !form.hod1) return "HOD 1";
    if (user?.can_edit_salary && (form.gross == null || Number.isNaN(form.gross)))
      return "Gross Salary";
    return null;
  }

  async function onSubmitRegister(e: { preventDefault(): void }) {
    e.preventDefault();
    ctrl.clearMessages();
    const missing = missingRequired();
    if (missing) {
      alert(`Please fill in ${missing} before registering the employee.`);
      return;
    }
    const res = await ctrl.registerEmployee(form);
    if (res?.status === "success") {
      setForm({ ...EMPTY_FORM, user_paswd: "abcd1234" });
    }
  }

  async function onSubmitEdit(e: { preventDefault(): void }) {
    e.preventDefault();
    ctrl.clearMessages();
    if (!ctrl.selectedEmployee) return;
    const missing = missingRequired();
    if (missing) {
      alert(`Please fill in ${missing} before saving the employee.`);
      return;
    }
    await ctrl.editEmployee(ctrl.selectedEmployee.empcode, form);
  }

  function applyPreset(preset: string) {
    const range = getPreset(preset);
    setReportRange(range);
    if (ctrl.reportEmployee) {
      ctrl.loadAttendanceReport(ctrl.reportEmployee, range.from, range.to);
    }
  }

  function runReport() {
    if (reportRange.from && reportRange.to && reportRange.to < reportRange.from) {
      alert("“To Date” cannot be earlier than “From Date”.");
      return;
    }
    if (ctrl.reportEmployee) {
      ctrl.loadAttendanceReport(
        ctrl.reportEmployee,
        reportRange.from,
        reportRange.to,
      );
    }
  }

  // ════════════════════════════════════════════
  // VIEW: LIST
  // ════════════════════════════════════════════
  if (view === "list") {
    const visibleEmployees = ctrl.employees.filter((emp) => {
      if (empFilter.dept && deptKey(employeeDeptName(emp.dept_no, refDepts)) !== empFilter.dept) return false;
      if (empFilter.gender && emp.sex !== empFilter.gender) return false;
      if (empFilter.location && emp.location !== empFilter.location) return false;
      return true;
    });
    const pageCount = Math.max(1, Math.ceil(visibleEmployees.length / EMP_PAGE_SIZE));
    const page = Math.min(empPage, pageCount - 1);
    const pageEmployees = visibleEmployees.slice(page * EMP_PAGE_SIZE, (page + 1) * EMP_PAGE_SIZE);
    const deptNames = new Map(refDepts.map((d) => [Number(d.dept_no), d.dept_name]));
    // One entry per department name: across companies the same department
    // (e.g. Kitchen) has a different DEPT_NO in each.
    const deptFilterOptions = Array.from(
      new Map(refDepts.filter((d) => deptKey(d.dept_name)).map((d) => [deptKey(d.dept_name), d.dept_name.trim()])),
      ([key, label]) => ({ key, label }),
    );

    return (
      <div className="animate-fade-in">
        {cardData && <EmployeeIDCard card={cardData} adminCardNo={user.card_no} onClose={() => setCardData(null)} />}
        {/* Section toggle */}
        <SectionNav />

        <PageHeader
          title="HRMS — Employee Management"
          subtitle="Manage employees and view attendance reports"
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => downloadEmployeesCSV(visibleEmployees, refDepts, refDesigs)}
                disabled={visibleEmployees.length === 0}
              >
                <Download className="h-4 w-4 mr-1.5" />
                CSV ({visibleEmployees.length})
              </Button>
              <Button
                variant="secondary"
                onClick={() => downloadEmployeesPDF(visibleEmployees, refDepts, refDesigs, user?.selected_company?.name)}
                disabled={visibleEmployees.length === 0}
              >
                <FileText className="h-4 w-4 mr-1.5" />
                PDF
              </Button>
              <Button onClick={startRegister}>
                <UserPlus className="h-4 w-4 mr-1.5" />
                Register Employee
              </Button>
            </div>
          }
        />

        {ctrl.error && (
          <div className="mb-4">
            <Alert
              type="error"
              message={ctrl.error}
              onClose={ctrl.clearMessages}
            />
          </div>
        )}

        {/* Filter + Search bar */}
        <Card className="mb-4">
          <CardContent className="py-4">
            <div className="flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row gap-3">
                {/* Status tabs */}
                <div className="flex gap-1 p-1 bg-gray-100 rounded-lg shrink-0">
                  {STATUS_TABS.map((tab) => (
                    <button
                      key={tab.value}
                      onClick={() => { setActiveTab(tab.value); setEmpPage(0); }}
                      className={`px-3 py-1.5 rounded-md text-sm font-medium transition-all ${
                        activeTab === tab.value
                          ? "bg-white text-indigo-700 shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {/* Search */}
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    type="text"
                    className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    placeholder="Filter by name, code, mobile, card#..."
                    value={localQuery}
                    onChange={(e) => {
                      setLocalQuery(e.target.value);
                      ctrl.filterByQuery(e.target.value);
                      setEmpPage(0);
                    }}
                  />
                </div>
              </div>
              {/* Advanced filters */}
              <div className="flex flex-wrap gap-2">
                <select
                  value={empFilter.dept}
                  onChange={(e) => { setEmpFilter((f) => ({ ...f, dept: e.target.value })); setEmpPage(0); }}
                  className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300 bg-white"
                >
                  <option value="">All Departments</option>
                  {deptFilterOptions.map((d) => (
                    <option key={d.key} value={d.key}>{d.label}</option>
                  ))}
                </select>
                <select
                  value={empFilter.gender}
                  onChange={(e) => { setEmpFilter((f) => ({ ...f, gender: e.target.value })); setEmpPage(0); }}
                  className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300 bg-white"
                >
                  <option value="">All Genders</option>
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>
                {(empFilter.dept || empFilter.gender) && (
                  <button
                    onClick={() => { setEmpFilter({ dept: "", gender: "", status: "", location: "" }); setEmpPage(0); }}
                    className="px-3 py-1.5 text-xs text-gray-500 hover:text-red-500 border border-gray-200 rounded-lg transition-colors"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Employee table */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-indigo-600" />
              <h2 className="text-lg font-semibold text-gray-900">
                Employee Directory
              </h2>
              {!ctrl.loading && (
                <span className="text-sm text-gray-400">
                  ({visibleEmployees.length})
                </span>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {ctrl.loading ? (
              <Spinner />
            ) : visibleEmployees.length === 0 ? (
              <div className="py-12 text-center text-gray-400">
                <Users className="h-12 w-12 mx-auto mb-3 opacity-50" />
                <p>No employees found</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50/50">
                      {[
                        "Employee",
                        "Code",
                        "Card#",
                        "Dept",
                        "Mobile",
                        "Status",
                        "Tracking",
                        "Actions",
                      ].map((h) => (
                        <th
                          key={h}
                          className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider px-4 py-3"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {pageEmployees.map((emp) => (
                      <tr
                        key={`${emp.unit_id ?? ""}-${emp.empcode}`}
                        className="hover:bg-gray-50/50 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="h-8 w-8 rounded-full bg-linear-to-br from-indigo-500 to-purple-500 flex items-center justify-center text-white text-xs font-semibold shrink-0">
                              {emp.name?.charAt(0) || "?"}
                            </div>
                            <div>
                              <p className="text-sm font-medium text-gray-900">
                                {emp.name}
                              </p>
                              {emp.email && (
                                <p className="text-xs text-gray-400">
                                  {emp.email}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                          {emp.ydc_empcd || "-"}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                          {emp.atdtcard || emp.card_no || "-"}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600">
                          {deptNames.get(Number(emp.dept_no)) || emp.dept_no || "-"}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600">
                          {emp.mobile || "-"}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={emp.status} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-1">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium w-fit ${
                              emp.track_location === "Y"
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-gray-100 text-gray-500"
                            }`}>
                              {emp.track_location === "Y" ? "Enabled" : "Disabled"}
                            </span>
                            {emp.track_location === "Y" && emp.track_location_hr && (
                              <span className="text-xs text-gray-400">
                                every {emp.track_location_hr}h
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => startEdit(emp.empcode)}
                            >
                              <Edit3 className="h-3.5 w-3.5 mr-1" />
                              Edit
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => startReport(emp)}
                            >
                              <BarChart2 className="h-3.5 w-3.5 mr-1" />
                              Report
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => startRoster(emp)}
                            >
                              <Calendar className="h-3.5 w-3.5 mr-1" />
                              Roster
                            </Button>
                            {/* "ID Card" and "Location" per-row actions removed (QA):
                                ID cards have a dedicated page, and the per-row
                                Location button only re-opened the shared Locations
                                tab regardless of the employee. */}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pageCount > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-gray-100 text-sm text-gray-600">
                    <span>
                      {page * EMP_PAGE_SIZE + 1}–{Math.min((page + 1) * EMP_PAGE_SIZE, visibleEmployees.length)} of {visibleEmployees.length}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setEmpPage(0)}>First</Button>
                      <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setEmpPage(page - 1)}>Prev</Button>
                      <span className="px-2">Page {page + 1} / {pageCount}</span>
                      <Button variant="secondary" size="sm" disabled={page >= pageCount - 1} onClick={() => setEmpPage(page + 1)}>Next</Button>
                      <Button variant="secondary" size="sm" disabled={page >= pageCount - 1} onClick={() => setEmpPage(pageCount - 1)}>Last</Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ════════════════════════════════════════════
  // VIEW: MONTHLY DUTY ROSTER (read-only, from DUTY_ROSTER)
  // ════════════════════════════════════════════
  if (view === "roster" && rosterEmp) {
    return (
      <div className="animate-fade-in">
        <DutyRosterPanel emp={rosterEmp} adminCardNo={user.card_no} onBack={goList} />
      </div>
    );
  }

  // ════════════════════════════════════════════
  // VIEW: ATTENDANCE REPORT
  // ════════════════════════════════════════════
  if (view === "report") {
    const emp = ctrl.reportEmployee;
    const summary = ctrl.attendanceSummary;
    const records = ctrl.attendanceRecords;

    return (
      <div className="animate-fade-in">
        <PageHeader
          title={`Attendance — ${emp?.name || ""}`}
          subtitle={`${emp?.empcode} | Card: ${emp?.atdtcard || emp?.card_no || "N/A"}`}
          actions={
            <Button variant="secondary" onClick={goList}>
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Back to List
            </Button>
          }
        />

        {ctrl.error && (
          <div className="mb-4">
            <Alert
              type="error"
              message={ctrl.error}
              onClose={ctrl.clearMessages}
            />
          </div>
        )}

        {/* Date range + presets */}
        <Card className="mb-6">
          <CardContent className="py-4">
            <div className="flex flex-wrap gap-2 mb-4">
              {[
                { label: "Today", preset: "today" },
                { label: "This Week", preset: "week" },
                { label: "This Month", preset: "month" },
                { label: "Pay Cycle (26–25)", preset: "paycycle" },
              ].map(({ label, preset }) => (
                <button
                  key={preset}
                  onClick={() => applyPreset(preset)}
                  className="px-3 py-1.5 text-sm rounded-lg border border-gray-200 hover:border-indigo-400 hover:text-indigo-700 transition-colors"
                >
                  <Calendar className="h-3.5 w-3.5 inline mr-1" />
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row items-end gap-3">
              <div className="flex-1 w-full">
                <Input
                  label="From Date"
                  type="date"
                  value={reportRange.from}
                  max={reportRange.to || undefined}
                  onChange={(e) =>
                    // Keep To >= From: if the new From is after To, push To along.
                    setReportRange((r) => ({
                      ...r,
                      from: e.target.value,
                      to: r.to && e.target.value > r.to ? e.target.value : r.to,
                    }))
                  }
                />
              </div>
              <div className="flex-1 w-full">
                <Input
                  label="To Date"
                  type="date"
                  value={reportRange.to}
                  min={reportRange.from || undefined}
                  onChange={(e) =>
                    setReportRange((r) => ({ ...r, to: e.target.value }))
                  }
                />
              </div>
              <Button
                onClick={runReport}
                loading={ctrl.reportLoading}
                className="w-full sm:w-auto"
              >
                <Search className="h-4 w-4 mr-1.5" />
                Load Report
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Summary cards */}
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
            {[
              {
                label: "Total Days",
                value: summary.total_days,
                cls: "text-gray-900",
              },
              {
                label: "Present",
                value: summary.present,
                cls: "text-emerald-600",
              },
              {
                label: "Absent",
                value: summary.absent_days,
                cls: "text-red-600",
              },
              {
                label: "Incomplete",
                value: summary.incomplete,
                cls: "text-amber-600",
              },
              {
                label: "Late",
                value: summary.late_days ?? 0,
                cls: "text-yellow-600",
              },
              {
                label: "Half Day",
                value: summary.half_days ?? 0,
                cls: "text-orange-600",
              },
            ].map(({ label, value, cls }) => (
              <Card key={label}>
                <CardContent className="py-4 text-center">
                  <p className={`text-xl font-bold ${cls}`}>{value}</p>
                  <p className="text-xs text-gray-500 mt-1">{label}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Download buttons */}
        <div className="flex gap-3 mb-6">
          <Button
            variant="secondary"
            onClick={() =>
              downloadCSV(
                records,
                emp?.name || "employee",
                reportRange.from,
                reportRange.to,
              )
            }
            disabled={records.length === 0}
          >
            <Download className="h-4 w-4 mr-1.5" />
            Download Excel (CSV)
          </Button>
          <Button
            variant="secondary"
            disabled={records.length === 0}
            onClick={() =>
              printTimesheetWindow(
                emp ?? {},
                records,
                summary,
                reportRange.from,
                reportRange.to,
                "view",
                user?.selected_company?.name,
              )
            }
          >
            <FileText className="h-4 w-4 mr-1.5" />
            View as PDF
          </Button>
          <Button
            variant="secondary"
            disabled={records.length === 0}
            onClick={() =>
              printTimesheetWindow(
                emp ?? {},
                records,
                summary,
                reportRange.from,
                reportRange.to,
                "print",
                user?.selected_company?.name,
              )
            }
          >
            <Printer className="h-4 w-4 mr-1.5" />
            Print / Save PDF
          </Button>
        </div>

        {/* Records table */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-indigo-600" />
              <h2 className="text-lg font-semibold text-gray-900">
                Attendance Records
              </h2>
              <span className="text-sm text-gray-400">({records.length})</span>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {ctrl.reportLoading ? (
              <Spinner />
            ) : records.length === 0 ? (
              <div className="py-12 text-center text-gray-400">
                <Clock className="h-12 w-12 mx-auto mb-3 opacity-50" />
                <p>No records found for selected period</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50/50">
                      {[
                        "Date",
                        "Day",
                        "Shift",
                        "In Time",
                        "Out Time",
                        "Working Hrs",
                        "Late",
                        "Half Day",
                        "Status",
                        "Remarks",
                      ].map((h) => (
                        <th
                          key={h}
                          className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider px-4 py-3"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {records.map((rec, i) => {
                      const isLate = !!rec.is_late;
                      const isHalf = !!rec.is_half_day;
                      const isAbsent = !!rec.is_absent;
                      const isIncomplete = rec.in_time && !rec.out_time;
                      const rowCls = isAbsent
                        ? "bg-red-50/60"
                        : isLate
                          ? "bg-yellow-50/70"
                          : isHalf
                            ? "bg-orange-50/60"
                            : isIncomplete
                              ? "bg-amber-50/60"
                              : "hover:bg-gray-50/50";
                      return (
                        <tr key={i} className={`transition-colors ${rowCls}`}>
                          <td className="px-4 py-3 text-sm font-medium text-gray-900">
                            {formatDate(rec.roster_date)}
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-600">
                            {rec.day_name || "—"}
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-600">
                            {rec.roster_shift || "G"}
                          </td>
                          <td className="px-4 py-3 text-sm">
                            <span
                              className={`flex items-center gap-1 ${isLate ? "text-yellow-700 font-semibold" : "text-gray-600"}`}
                            >
                              <Timer className="h-3.5 w-3.5 shrink-0" />
                              {rec.in_time || "—"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-600">
                            <span className="flex items-center gap-1">
                              <Timer className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                              {rec.out_time ||
                                (isIncomplete ? (
                                  <span className="text-amber-600 font-medium">
                                    Waiting
                                  </span>
                                ) : (
                                  "—"
                                ))}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-600">
                            {rec.in_time
                              ? `${rec.w_hrs ?? 0}h ${rec.w_mnt ?? 0}m`
                              : "—"}
                          </td>
                          <td className="px-4 py-3 text-sm">
                            {isLate ? (
                              <span className="flex items-center gap-1 text-yellow-700 font-medium">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                Late
                              </span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-sm">
                            {isHalf ? (
                              <span className="text-orange-600 font-medium">Half Day</span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge
                              status={rec.status || "—"}
                              className={rec.is_leave ? "bg-indigo-100 text-indigo-800" : undefined}
                            />
                          </td>
                          {/* Same derived line the HRMS Attendance screen shows:
                              leave type + the employee's reason, "Absent", or the
                              roster's own remark. */}
                          <td className={`px-4 py-3 text-sm ${
                            rec.is_leave ? "text-indigo-700" : "text-gray-500 italic"
                          }`}>
                            {rec.remarks || rec.roster_remarks || ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ════════════════════════════════════════════
  // VIEW: REGISTER / EDIT FORM
  // ════════════════════════════════════════════
  const isEdit = view === "edit";
  if (isEdit && ctrl.loading) return <Spinner />;

  const deptOptions = refDepts.map((d) => ({ value: String(d.dept_no), label: d.dept_name }));
  const desigOptions = refDesigs.map((d) => ({ value: d.desg_cd, label: d.desg_desc }));
  const locationOptions = refLocations.map((l) => ({ value: l.lcode, label: l.descr }));
  // Value = mobile number, which is what HOD1/HOD2 hold on the employee row.
  // HR is moving this employee to another branch, so the transfer date is asked
  // for. Only on edit: on register the branch is the initial placement, not a
  // transfer.
  const isTransfer =
    isEdit && !!originalLocation && String(form.location ?? "") !== originalLocation;

  // Units are listed so same-named people in different companies can be told
  // apart when the pickers cover every company (YDC).
  const unitName = (id: number | string) =>
    refUnits.find((u) => String(u.unit_id) === String(id))?.unit_name ?? "";
  const hodOptions = refHods.map((h) => {
    const where = [h.department, allCompanyPickers ? unitName(h.unit_id) : ""].filter(Boolean).join(", ");
    const name = where ? `${h.name} — ${where}` : h.name;
    // No usable mobile: shown so HR can see the person exists, but not
    // pickable — leave approval finds a HOD by mobile number.
    const key = hodKey(h.mobile);
    return key
      ? { value: key, label: `${name} (${key})` }
      : { value: `no-mobile:${h.empcode}`, label: `${name} — no mobile number, add one first`, disabled: true };
  });

  return (
    <div className="animate-fade-in">
      <PageHeader
        title={
          isEdit
            ? `Edit Employee — ${ctrl.selectedEmployee?.empcode}`
            : "Register New Employee"
        }
        subtitle={
          isEdit
            ? "Modify employee details"
            : "Fill in the details to register a new employee"
        }
        actions={
          <Button variant="secondary" onClick={goList}>
            <ArrowLeft className="h-4 w-4 mr-1.5" />
            Back to List
          </Button>
        }
      />

      {ctrl.error && (
        <div className="mb-4">
          <Alert
            type="error"
            message={ctrl.error}
            onClose={ctrl.clearMessages}
          />
        </div>
      )}
      {ctrl.success && (
        <div className="mb-4">
          <Alert
            type="success"
            message={ctrl.success}
            onClose={ctrl.clearMessages}
          />
        </div>
      )}
      {pwMessage && (
        <div className="mb-4">
          <Alert type="success" message={pwMessage} onClose={() => setPwMessage(null)} />
        </div>
      )}

      <form onSubmit={isEdit ? onSubmitEdit : onSubmitRegister}>
        {/* Personal */}
        <Card className="mb-6">
          <CardHeader>
            <h2 className="text-lg font-semibold text-gray-900">
              Personal Information
            </h2>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Input
                label="Full Name *"
                value={form.name}
                onChange={(e) => updateField("name", e.target.value)}
                placeholder="Employee full name"
                required
              />
              <Input
                label="Father / Husband Name"
                value={form.fhname || ""}
                onChange={(e) => updateField("fhname", e.target.value)}
                placeholder="Father or husband name"
              />
              <Select
                label="Gender"
                options={sexOptions}
                value={form.sex || ""}
                onChange={(e) => updateField("sex", e.target.value)}
              />
              <Input
                label="Date of Birth *"
                type="date"
                value={form.dtofbrth || ""}
                onChange={(e) => updateField("dtofbrth", e.target.value)}
                required
              />
              <Input
                label="NIC Number *"
                value={form.nicno || ""}
                onChange={(e) => updateField("nicno", formatNIC(e.target.value))}
                placeholder="4XXXX-XXXXXXX-X"
                maxLength={15}
                required
              />
              <Select
                label="Marital Status"
                options={uiConfig.emp_code_style === "numeric" ? numericMarstatOptions : marstatOptions}
                value={form.marstat || ""}
                onChange={(e) => updateField("marstat", e.target.value)}
              />
              <Select
                label="Religion"
                value={form.religion || ""}
                onChange={(e) => updateField("religion", e.target.value)}
                options={uiConfig.emp_code_style === "numeric" ? numericReligionOptions : [
                  { value: "", label: "Select religion" },
                  // Drop junk reference rows whose label is just a number (e.g. "1", "11").
                  ...refReligions
                    .filter((r) => r.label && !/^\d+$/.test(r.label.trim()))
                    .map((r) => ({ value: r.code, label: r.label })),
                ]}
              />
              <Select
                label="Blood Group"
                value={form.bldgrp || ""}
                onChange={(e) => updateField("bldgrp", e.target.value)}
                options={[
                  { value: "", label: refBG.length ? "Select blood group" : "Add in Setup → Blood Groups" },
                  ...refBG.map((b) => ({ value: b.blood_group, label: b.blood_group })),
                ]}
              />
              {/* Digits only, 10 or 11 (0300 1234567 with or without the
                  leading zero). Anything longer is rejected as it is typed. */}
              <Input
                label="Mobile Number *"
                type="tel"
                inputMode="numeric"
                value={form.mobile || ""}
                onChange={(e) => updateField("mobile", e.target.value.replace(/\D/g, "").slice(0, 11))}
                placeholder="03001234567"
                maxLength={11}
                required
              />
              <Input
                label="Email Address"
                type="email"
                value={form.email || ""}
                onChange={(e) => updateField("email", e.target.value)}
                placeholder="email@example.com"
              />
              <div className="sm:col-span-2 lg:col-span-3">
                <Input
                  label="Address"
                  value={form.address || ""}
                  onChange={(e) => updateField("address", e.target.value)}
                  placeholder="Full address"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Employment */}
        <Card className="mb-6">
          <CardHeader>
            <h2 className="text-lg font-semibold text-gray-900">
              Employment Information
            </h2>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Input
                label="Attendance Card #"
                value={form.atdtcard || ""}
                onChange={(e) => updateField("atdtcard", e.target.value)}
                placeholder="Card number"
              />
              <Select
                label="Cadre"
                options={cadreOptions(form.grade_cd)}
                value={form.grade_cd || ""}
                onChange={(e) => updateField("grade_cd", e.target.value)}
              />
              <Input
                label="Date of Appointment *"
                type="date"
                value={form.dtofappt || ""}
                onChange={(e) => {
                  const appt = e.target.value;
                  // Keep the confirmation date in step with a chosen probation period.
                  setForm((prev) => ({
                    ...prev,
                    dtofappt: appt,
                    ...(prev.probation !== undefined && prev.probation !== "" && appt
                      ? { dtofconfirm: addMonthsYmd(appt, Number(prev.probation)) } : {}),
                  }));
                }}
                required
              />
              <Select
                label="Probation Period (sets confirmation date)"
                options={PROBATION_OPTIONS}
                value={form.probation ?? ""}
                onChange={(e) => {
                  const p = e.target.value;
                  // Confirmation = appointment + probation months. It stays
                  // editable below for dates that need a manual adjustment.
                  setForm((prev) => ({
                    ...prev,
                    probation: p,
                    ...(p !== "" && prev.dtofappt ? { dtofconfirm: addMonthsYmd(prev.dtofappt, Number(p)) } : {}),
                  }));
                }}
              />
              <SearchableSelect
                label="Department *"
                value={matchCode(form.dept_no, deptOptions)}
                onChange={(v) => updateField("dept_no", v)}
                placeholder="Search department…"
                options={deptOptions}
              />
              <SearchableSelect
                label="Designation *"
                value={matchCode(form.desg_cd, desigOptions)}
                onChange={(v) => updateField("desg_cd", v)}
                placeholder="Search designation…"
                options={desigOptions}
              />
              <SearchableSelect
                label="Employee Status"
                value={form.emp_status || ""}
                onChange={(v) => updateField("emp_status", v)}
                placeholder="Search status…"
                options={refEmpStatuses.map((s) => ({ value: s.emp_status, label: s.descr }))}
              />
              <Input
                label="Date of Confirmation"
                type="date"
                value={form.dtofconfirm || ""}
                onChange={(e) => updateField("dtofconfirm", e.target.value)}
              />
              {/* Provident Fund membership — the salary process deducts PF only
                  for members (PF_IND = Y) who are Permanent, from the
                  membership date. Saved with the rest of the profile. */}
              {isEdit && (
                <div className="sm:col-span-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 space-y-2">
                  <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-indigo-600"
                      checked={form.pf_ind === "Y"}
                      onChange={(e) => {
                        const on = e.target.checked;
                        updateField("pf_ind", on ? "Y" : "N");
                        if (on && !form.pf_mem_dt) updateField("pf_mem_dt", form.dtofconfirm || todayStr());
                      }}
                    />
                    Provident Fund member (deduct PF from salary)
                  </label>
                  {form.pf_ind === "Y" && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                      <Input
                        label="PF Member Since"
                        type="date"
                        value={form.pf_mem_dt || ""}
                        onChange={(e) => updateField("pf_mem_dt", e.target.value)}
                      />
                      {form.emp_status !== "2" ? (
                        <p className="text-xs text-amber-700 pb-2">
                          PF is deducted only for Permanent employees — set Employee Status to Permanent.
                        </p>
                      ) : (
                        <p className="text-xs text-gray-500 pb-2">
                          PF = (earned gross − designation FPO) ÷ 1.55 × 8.33%, company adds the same.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
              <SearchableSelect
                label="Qualification"
                value={form.qfication || ""}
                onChange={(v) => updateField("qfication", v)}
                placeholder="Search qualification…"
                options={[
                  ...refQuals.map((q) => ({ value: q.code, label: q.descr })),
                  // Legacy free-text value not in the DEGREE master — keep it visible.
                  ...(form.qfication && !refQuals.some((q) => q.code === form.qfication)
                    ? [{ value: form.qfication, label: form.qfication }] : []),
                ]}
              />
              <Input
                label="Qualification Detail"
                value={form.qual_detail || ""}
                onChange={(e) => updateField("qual_detail", e.target.value)}
                placeholder="e.g. BSc Computer Science, Punjab University"
              />
              <SearchableSelect
                label="Reporting Officer"
                value={form.rpt_officer || ""}
                onChange={(v) => updateField("rpt_officer", v)}
                placeholder="Type a name or code…"
                options={refRptOfficers.map((o) => {
                  const unit = allCompanyPickers && o.unit_id != null ? unitName(o.unit_id) : "";
                  return { value: o.empcode, label: unit ? `${o.name} — ${unit} (${o.empcode})` : `${o.name} (${o.empcode})` };
                })}
              />
              <Select
                label="Status"
                options={statusOptions}
                value={form.status || "A"}
                onChange={(e) => {
                  const v = e.target.value;
                  updateField("status", v);
                  // Marking someone Left starts from "left today"; HR can pick
                  // the real (earlier) last day. Back to Active clears it.
                  if (v === "L" && !form.dtofresign) updateField("dtofresign", todayYmd());
                  if (v === "A") updateField("dtofresign", "");
                }}
              />
              {/* Left employees: the salary run pays them for the days up to
                  and including this date (HR_EMP_MASTER.DTOFRESIGN). */}
              {isEdit && form.status === "L" && (
                <Input
                  label={originalStatus === "A" ? "Last Working Day *" : "Last Working Day"}
                  type="date"
                  max={todayYmd()}
                  value={form.dtofresign || ""}
                  onChange={(e) => updateField("dtofresign", e.target.value)}
                  required={originalStatus === "A"}
                />
              )}
              {/* Company is not selectable: an employee belongs to the HR user's
                  own company, which comes from the sidebar selection. Shown
                  read-only so it is still visible on the record. */}
              <Input
                label="Company / Unit"
                value={
                  refUnits.find((u) => String(u.unit_id) === String(form.unit_id))?.unit_name
                  || (form.unit_id != null ? String(form.unit_id) : "—")
                }
                readOnly
                disabled
              />
              <SearchableSelect
                label="Branch / Location *"
                value={matchCode(form.location, locationOptions)}
                onChange={(v) => updateField("location", v)}
                placeholder="Select branch…"
                options={locationOptions}
              />
              {/* Appears only once the branch actually changes; stored in
                  HR_EMP_MASTER.TRANSFER_DATE. */}
              {isTransfer && (
                <Input
                  label="Transfer Date *"
                  type="date"
                  value={form.transfer_date || ""}
                  onChange={(e) => updateField("transfer_date", e.target.value)}
                  required
                />
              )}
              <Input
                label="Working Hours"
                type="number"
                min={0}
                value={form.w_hour?.toString() || ""}
                onChange={(e) =>
                  updateField(
                    "w_hour",
                    e.target.value ? Math.max(0, parseFloat(e.target.value)) : undefined,
                  )
                }
              />
            </div>
          </CardContent>
        </Card>

        {/* Salary & Admin */}
        <Card className="mb-6">
          <CardHeader>
            <h2 className="text-lg font-semibold text-gray-900">
              Salary & Access
            </h2>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Basic is shown as payroll computes it: (gross − designation FPO) ÷ 1.55.
                  Never edited here — the stored BASIC column is set by the DB trigger. */}
              <Input
                label="Basic Salary (auto — (gross − FPO) ÷ 1.55)"
                value={formatNumber(
                  form.gross != null
                    ? Math.max(0, (form.gross - (Number(refDesigs.find((d) => String(d.desg_cd) === String(form.desg_cd))?.fpo_amount) || 0)) / 1.55)
                    : form.basic,
                )}
                readOnly
                disabled
              />
              {user?.can_edit_salary ? (
                <Input
                  label="Gross Salary *"
                  amount
                  value={form.gross?.toString() ?? ""}
                  onChange={(e) => updateField("gross", e.target.value ? Math.max(0, parseFloat(e.target.value)) : undefined)}
                  required
                />
              ) : (
                <Input
                  label="Gross Salary (view-only)"
                  value={formatNumber(ctrl.selectedEmployee?.sal_gross)}
                  readOnly
                  disabled
                />
              )}
              <SearchableSelect
                label="Bank"
                value={form.bnkcode || ""}
                onChange={(v) => { updateField("bnkcode", v); updateField("brncode", ""); }}
                placeholder="Search bank…"
                options={refBanks.map((b) => ({ value: b.bnkcode, label: b.bnkname }))}
              />
              <SearchableSelect
                label="Bank Branch"
                value={form.brncode || ""}
                onChange={(v) => updateField("brncode", v)}
                placeholder={form.bnkcode ? "Search branch…" : "Select a bank first"}
                disabled={!form.bnkcode}
                options={refBankBranches.map((b) => ({ value: b.brncode, label: b.brnname }))}
              />
              <Input
                label="Bank Account Number"
                value={form.bnkacct || ""}
                onChange={(e) => updateField("bnkacct", e.target.value)}
                placeholder="Account number"
              />
              <Input
                label="N.T.N #"
                value={form.ntn || ""}
                onChange={(e) => updateField("ntn", e.target.value)}
                placeholder="National Tax Number"
              />
              <Input
                label="EOBI #"
                value={form.eobi_no || ""}
                onChange={(e) => updateField("eobi_no", e.target.value)}
                placeholder="EOBI registration number"
                maxLength={15}
              />
              <Select
                label="HR Admin"
                options={hrAdminOptions}
                value={form.hr_admin || "N"}
                onChange={(e) => updateField("hr_admin", e.target.value)}
              />
              {/* This is the INITIAL password, stored on the HRMS record. The
                  employee's own password changes are written to their login
                  account instead, so nothing they choose ever shows up here.
                  Reset copies this value back over their live password. */}
              <div className="space-y-1.5">
                <Input
                  label="Initial Password"
                  value={form.user_paswd || ""}
                  onChange={(e) => updateField("user_paswd", e.target.value)}
                  placeholder="Set employee password"
                />
                {isEdit && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={resetPassword}
                      loading={resettingPw}
                    >
                      <KeyRound className="h-4 w-4 mr-1.5" /> Reset to initial password
                    </Button>
                    <span className="text-xs text-gray-400">
                      Overrides whatever the employee set.
                    </span>
                  </div>
                )}
              </div>
              {/* HOD 1 / HOD 2 approve this employee's leave. The column stores
                  the approver's mobile number (HOD1_MNO on the application), and
                  the list is limited to the selected company's employees. */}
              <SearchableSelect
                label={uiConfig.hod1_required ? "HOD 1 (approves leave) *" : "HOD 1 (approves leave)"}
                value={hodKey(form.hod1)}
                onChange={(v) => updateField("hod1", hodKey(v) || null)}
                placeholder="Search employee…"
                options={hodOptions.filter((o) => !form.hod2 || o.value !== hodKey(form.hod2))}
              />
              <SearchableSelect
                label="HOD 2 (second approval)"
                value={hodKey(form.hod2)}
                onChange={(v) => updateField("hod2", hodKey(v) || null)}
                placeholder="Search employee…"
                options={hodOptions.filter((o) => !form.hod1 || o.value !== hodKey(form.hod1))}
              />
            </div>
          </CardContent>
        </Card>

        {/* Location Tracking */}
        <Card className="mb-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <MapPin className="h-5 w-5 text-indigo-500" />
              <h2 className="text-lg font-semibold text-gray-900">Location Tracking</h2>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Select
                label="Track Location"
                options={[
                  { value: "N", label: "Disabled" },
                  { value: "Y", label: "Enabled" },
                ]}
                value={form.track_location || "N"}
                onChange={(e) => updateField("track_location", e.target.value)}
              />
              <Input
                label="Tracking Interval (hours)"
                type="number"
                value={form.track_location_hr?.toString() || "2"}
                onChange={(e) =>
                  updateField(
                    "track_location_hr",
                    e.target.value ? parseInt(e.target.value) : 2,
                  )
                }
                placeholder="1–24 hours"
              />
              {isEdit && ctrl.selectedEmployee?.atdtcard && (
                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => viewLocation(ctrl.selectedEmployee?.atdtcard ?? "")}
                  >
                    <Navigation className="h-4 w-4 mr-1.5" />
                    View Location History
                  </Button>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Profile photo + Documents — only for an existing employee (needs an empcode) */}
        {isEdit && ctrl.selectedEmployee?.empcode && (
          <>
            <EmployeePhoto empcode={ctrl.selectedEmployee.empcode} adminCardNo={user!.card_no} />
            <EmployeeDocuments empcode={ctrl.selectedEmployee.empcode} adminCardNo={user!.card_no} />
          </>
        )}

        <div className="flex justify-end gap-3 mb-8">
          <Button type="button" variant="secondary" onClick={goList}>
            <X className="h-4 w-4 mr-1.5" />
            Cancel
          </Button>
          <Button type="submit" loading={ctrl.saving}>
            <Save className="h-4 w-4 mr-1.5" />
            {isEdit ? "Update Employee" : "Register Employee"}
          </Button>
        </div>
      </form>
    </div>
  );
}
