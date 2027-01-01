"use client";

// "Complete Employee Detail" — every relevant HR_EMP_MASTER field. One spec
// (CED_SECTIONS) drives the on-screen table, the CSV and the printed sheet, so
// the three can never disagree about which fields the report carries.

import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { downloadTableCsv } from "@/lib/printTable";
import { initCap } from "@/lib/textCase";
import type { CompleteEmployeeReport, CompleteEmployeeRow, ReportMetaData } from "@/services/reportService";

type Key = keyof CompleteEmployeeRow;
export interface CedField { key: Key; label: string; money?: boolean }

export const CED_SECTIONS: { title: string; fields: CedField[] }[] = [
  {
    title: "Identity",
    fields: [
      { key: "code", label: "Emp code" }, { key: "ydc_code", label: "Employee code (HR)" },
      { key: "attendance_card", label: "Attendance card" }, { key: "employee_name", label: "Name" },
      { key: "father_name", label: "Father name" }, { key: "gender", label: "Gender" },
      { key: "date_of_birth", label: "Date of birth" }, { key: "place_of_birth", label: "Place of birth" },
      { key: "cnic", label: "CNIC" }, { key: "cnic_expiry", label: "CNIC expiry" },
      { key: "religion", label: "Religion" }, { key: "marital_status", label: "Marital status" },
      { key: "blood_group", label: "Blood group" },
    ],
  },
  {
    title: "Contact",
    fields: [
      { key: "mobile", label: "Mobile" }, { key: "phone", label: "Phone" }, { key: "email", label: "Email" },
      { key: "address", label: "Address" }, { key: "permanent_address", label: "Permanent address" },
    ],
  },
  {
    title: "Employment",
    fields: [
      { key: "company", label: "Company" }, { key: "branch", label: "Branch" },
      { key: "department", label: "Department" }, { key: "designation", label: "Designation" },
      { key: "cadre", label: "Cadre" }, { key: "employment_type", label: "Employment type" },
      { key: "status", label: "Status" }, { key: "date_of_joining", label: "Date of joining" },
      { key: "probation", label: "Probation" }, { key: "date_of_confirmation", label: "Confirmation date" },
      { key: "confirmed", label: "Confirmed" }, { key: "reporting_officer", label: "Reporting officer" },
      { key: "hod1", label: "HOD 1" }, { key: "hod2", label: "HOD 2" },
      { key: "shift", label: "Shift" }, { key: "working_hours", label: "Working hours" },
      { key: "transfer_date", label: "Transfer date" }, { key: "last_promotion", label: "Last promotion" },
      { key: "last_increment", label: "Last increment" }, { key: "resignation_date", label: "Resignation date" },
      { key: "resignation_reason", label: "Resignation reason" }, { key: "qualification", label: "Qualification" },
    ],
  },
  {
    title: "Pay",
    fields: [
      { key: "gross", label: "Gross", money: true }, { key: "basic", label: "Basic", money: true },
      { key: "bank", label: "Bank" }, { key: "bank_branch_code", label: "Bank branch code" },
      { key: "account_no", label: "Account #" }, { key: "ntn", label: "NTN" }, { key: "eobi_no", label: "EOBI #" },
      { key: "pf_member", label: "PF member" }, { key: "pf_member_since", label: "PF member since" },
      { key: "tax_type", label: "Tax type" }, { key: "hold_salary", label: "Hold salary" },
    ],
  },
  {
    title: "Next of kin / emergency",
    fields: [
      { key: "next_of_kin", label: "Next of kin" }, { key: "next_of_kin_cnic", label: "Next of kin CNIC" },
      { key: "next_of_kin_mobile", label: "Next of kin mobile" }, { key: "next_of_kin_relation", label: "Next of kin relation" },
      { key: "emergency_contact", label: "Emergency contact" }, { key: "emergency_mobile", label: "Emergency mobile" },
      { key: "emergency_relation", label: "Emergency relation" },
    ],
  },
];

/** Every field in report order — the columns of the screen table and the CSV. */
export const CED_COLUMNS: CedField[] = CED_SECTIONS.flatMap((s) => s.fields);

const money = (v: unknown) => (v == null || v === "" || Number(v) === 0 ? "" : Math.round(Number(v)).toLocaleString("en-US"));
export const cedCell = (r: CompleteEmployeeRow | Record<string, unknown>, f: CedField): string => {
  const v = (r as Record<string, unknown>)[f.key];
  return f.money ? money(v) : initCap(String(v ?? ""));
};

/** The filters the run used, as one readable line (CSV header, print sheet). */
export function cedFilterLine(meta?: ReportMetaData): string {
  const f = (meta?.filters ?? {}) as Record<string, unknown>;
  const label: Record<string, string> = {
    status: "Status", department: "Department", designation: "Designation", cadre: "Cadre",
    emp_status: "Employment type", gender: "Gender", joined_from: "Joined from", joined_to: "Joined to", search: "Search",
  };
  const parts = Object.entries(label)
    .filter(([k]) => f[k] != null && String(f[k]).trim() !== "")
    .map(([k, l]) => `${l}: ${k === "gender" ? (f[k] === "F" ? "Female" : "Male") : String(f[k])}`);
  if (meta?.location_name) parts.unshift(`Branch: ${meta.location_name}`);
  return parts.join(" · ");
}

export function downloadCompleteEmployeeCsv(data: CompleteEmployeeReport, companyName: string) {
  downloadTableCsv({
    companyName,
    title: "Complete employee detail",
    meta: cedFilterLine(data.meta),
    columns: ["Sr.#", ...CED_COLUMNS.map((c) => c.label)],
    rows: data.rows.map((r, i) => [i + 1, ...CED_COLUMNS.map((c) => cedCell(r, c))]),
  });
}

/** Printed sheet: one block per employee, fields grouped by section. */
export function CompleteEmployeeSheet({ data, companyName, compc }: {
  data: CompleteEmployeeReport; companyName: string; compc?: string;
}) {
  const rows = data?.rows ?? [];
  const filters = cedFilterLine(data?.meta);
  return (
    <>
      <div className="text-center mb-3">
        <div className="flex items-center justify-center gap-2">
          <CompanyLogo compc={compc} className="h-7 max-w-[70px]" />
          <h1 className="text-xl font-bold text-blue-700 tracking-wide">{companyName}</h1>
        </div>
        <h2 className="text-sm font-bold text-red-700 mt-0.5">Complete employee detail</h2>
        {filters && <div className="text-[10px] text-gray-700 mt-0.5">{filters}</div>}
        <div className="text-[10px] text-gray-500">{rows.length} employees</div>
      </div>

      {rows.map((r, i) => (
        <div key={`${r.unit_id ?? ""}|${r.code}`} className="border border-black mb-3 break-inside-avoid" style={{ pageBreakInside: "avoid" }}>
          <div className="bg-gray-100 border-b border-black px-2 py-1 flex justify-between text-[11px] font-bold">
            <span>{i + 1}. {r.employee_name}{r.ydc_code ? ` (${r.ydc_code})` : ""}</span>
            <span className="font-mono">{r.code}{r.company ? ` · ${r.company}` : ""}</span>
          </div>
          {CED_SECTIONS.map((s) => {
            const filled = s.fields.filter((f) => cedCell(r, f) !== "");
            if (!filled.length) return null;
            return (
              <div key={s.title} className="px-2 py-1 border-b border-gray-300 last:border-0">
                <div className="text-[9px] font-bold capitalize tracking-wide text-indigo-700">{s.title}</div>
                <div className="grid grid-cols-4 gap-x-3 gap-y-0.5 text-[9.5px]">
                  {filled.map((f) => (
                    <div key={f.key} className="flex gap-1 min-w-0">
                      <span className="text-gray-500 shrink-0">{f.label}:</span>
                      <span className="font-semibold break-words min-w-0">{cedCell(r, f)}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {!rows.length && <div className="text-center text-gray-500 py-6">No records.</div>}
    </>
  );
}
