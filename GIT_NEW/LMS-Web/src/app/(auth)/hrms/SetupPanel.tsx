"use client";

import { nameCase } from "@/lib/textCase";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  Plus, Check, Loader2, RefreshCw, Settings, Pencil, X, Trash2, Upload,
  Image as ImageIcon, Building2, BadgeCheck, Landmark, ChevronRight, ClipboardList, CalendarClock, CalendarHeart,
} from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { Button } from "@/components/ui/Button";
import { RosterDefaultPanel } from "./RosterDefaultPanel";
import { HolidaysPanel } from "./HolidaysPanel";
import { useAuth } from "@/context/AuthContext";
import { uploadCompanyLogo } from "@/services/documentService";
import { companyLogoUrl } from "@/components/ui/CompanyLogo";
import {
  fetchDepartmentsUsage, fetchGrades, fetchDesignationsUsage, fetchLocationsUsage, updateDesignation, deleteDesignation, updateDepartment, deleteDepartment, fetchShifts, fetchShiftLov, fetchBloodGroups, addDepartment, addDesignation, addBloodGroup, addLocation, updateLocation, fetchEmpStatuses, fetchBanks, fetchBankBranches, fetchQualifications, addEmpStatus, deleteEmpStatus, addBank, deleteBank, addBankBranch, deleteBankBranch, addQualification, deleteQualification, fetchInterviewTypes, addInterviewType, deleteInterviewType, type Department, type Grade, type Designation, type Shift, type ShiftLov, type BloodGroup, type Location, type EmpStatus, type Bank, type BankBranch, type Qualification, type InterviewType, updateEmpStatus, updateQualification, updateBank, updateBankBranch, updateInterviewType, updateBloodGroup, deleteBloodGroup,
  fetchLeaveTypes, type LeaveTypeMaster,
} from "@/services/referenceService";
import { ShiftsSection } from "./ShiftsSection";
import { LeaveTypesSection } from "./LeaveTypesSection";

// ─── Types ────────────────────────────────────────────────

type Tab = "departments" | "designations" | "shifts" | "roster_defaults" | "blood_groups" | "locations"
  | "emp_statuses" | "banks" | "bank_branches" | "qualifications" | "company_logo"
  | "interview_types" | "leave_types" | "holidays";

const TAB_LABEL: Record<Tab, string> = {
  departments: "Departments", designations: "Designations",
  locations: "Locations", emp_statuses: "Employee Status",
  qualifications: "Qualifications", blood_groups: "Blood Groups", shifts: "Shifts",
  roster_defaults: "Roster Default",
  banks: "Banks", bank_branches: "Bank Branches", company_logo: "Company Logo",
  interview_types: "Interview Types", leave_types: "Leave Types",
  holidays: "Holidays",
};

// Master tables grouped into a few areas so Setup reads as clear sections
// instead of one long row of tabs.
interface SetupGroup { id: string; label: string; icon: React.ElementType; desc: string; tabs: Tab[] }

const GROUPS: SetupGroup[] = [
  {
    id: "organization", label: "Organization", icon: Building2,
    desc: "Company structure: departments, designations and branches.",
    tabs: ["departments", "designations", "locations"],
  },
  {
    id: "employee", label: "Employee", icon: BadgeCheck,
    desc: "Employee attributes used on the employee form.",
    tabs: ["emp_statuses", "qualifications", "blood_groups", "shifts", "roster_defaults"],
  },
  {
    id: "banking", label: "Banking", icon: Landmark,
    desc: "Banks and their branches for salary accounts.",
    tabs: ["banks", "bank_branches"],
  },
  {
    id: "leave", label: "Leave", icon: CalendarClock,
    desc: "Leave types available to this company's employees.",
    tabs: ["leave_types"],
  },
  {
    id: "holidays", label: "Holidays", icon: CalendarHeart,
    desc: "Public holidays for selected branches — marked as holiday on their duty roster.",
    tabs: ["holidays"],
  },
  {
    id: "interviews", label: "Interviews", icon: ClipboardList,
    desc: "Interview round types used when scheduling recruitment interviews.",
    tabs: ["interview_types"],
  },
  {
    id: "branding", label: "Branding", icon: ImageIcon,
    desc: "Company logo shown on ID cards and payslips.",
    tabs: ["company_logo"],
  },
];

/** Tabs whose data is per branch (or can be narrowed to one). */
const BRANCH_TABS: Tab[] = ["departments", "designations", "shifts", "roster_defaults", "holidays", "leave_types", "interview_types"];
/** Stored per branch — always run for one branch, never "All". */
const BRANCH_REQUIRED: Tab[] = ["shifts", "roster_defaults"];
/** Shared by every company — no company/branch filter applies. */
const GLOBAL_TABS: Tab[] = ["emp_statuses", "qualifications", "blood_groups"];

// ─── Inline add row ───────────────────────────────────────

type AddField = { key: string; label: string; placeholder: string; optional?: boolean; col?: number };

function AddRow({
  fields,
  onSave,
  columnCount,
}: {
  fields: AddField[];
  onSave: (values: Record<string, string>) => Promise<void>;
  /** When set, one cell per table column; each field sits under its `col` (default: its index). */
  columnCount?: number;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, ""]))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (fields.some((f) => !f.optional && !values[f.key].trim())) {
      setError("Required fields must be filled");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(values);
      setValues(Object.fromEntries(fields.map((f) => [f.key, ""])));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  const inputFor = (f: AddField) => (
    <input
      type="text"
      value={values[f.key]}
      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
      onKeyDown={(e) => e.key === "Enter" && handleSave()}
      placeholder={f.placeholder}
      className="w-full border border-indigo-200 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
    />
  );

  return (
    <tr className="bg-indigo-50/60">
      {columnCount === undefined
        ? fields.map((f) => (
            <td key={f.key} className="px-4 py-2">{inputFor(f)}</td>
          ))
        : Array.from({ length: columnCount }, (_, c) => {
            const f = fields.find((x, i) => (x.col ?? i) === c);
            return <td key={c} className="px-4 py-2">{f && inputFor(f)}</td>;
          })}
      <td className="px-4 py-2">
        <div className="flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-medium rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            Save
          </button>
          {error && <span className="text-xs text-red-500">{error}</span>}
        </div>
      </td>
    </tr>
  );
}

// ─── Table wrapper ────────────────────────────────────────

function MasterTable({
  columns,
  rows,
  loading,
  onRefresh,
  addFields,
  onAdd,
  onDelete,
  onEdit,
  editColumn = 1,
  editColumns,
  editOptions,
}: {
  columns: string[];
  rows: (string | number | null | undefined)[][];
  loading: boolean;
  onRefresh: () => void;
  addFields: AddField[];
  onAdd: (values: Record<string, string>) => Promise<void>;
  onDelete?: (rowIndex: number) => Promise<void>;
  /**
   * Save the edited row. `value` is the first edited column; `values` holds
   * every edited column by index (for tables that edit more than one).
   */
  onEdit?: (rowIndex: number, value: string, values: Record<number, string>) => Promise<void>;
  /** Which column the inline editor edits (the name/description). */
  editColumn?: number;
  /** Several editable columns instead of `editColumn`. */
  editColumns?: number[];
  /** Columns edited with a dropdown instead of a text box. */
  editOptions?: Record<number, { value: string; label: string }[]>;
}) {
  const editCols = editColumns ?? [editColumn];
  const [showAdd, setShowAdd] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [editingRow, setEditingRow] = useState<number | null>(null);
  const [editValues, setEditValues] = useState<Record<number, string>>({});
  const [savingEdit, setSavingEdit] = useState(false);

  async function saveEdit(i: number) {
    if (!onEdit) return;
    const vals = Object.fromEntries(editCols.map((c) => [c, (editValues[c] ?? "").trim()]));
    const v = vals[editCols[0]];
    if (!v) return;
    setSavingEdit(true);
    try {
      await onEdit(i, v, vals);
      setEditingRow(null);
      onRefresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(i: number) {
    if (!onDelete) return;
    if (!confirm("Remove this entry?")) return;
    setDeleting(i);
    try {
      await onDelete(i);
      onRefresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to remove");
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm text-gray-500">{rows.length} records</span>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setShowAdd((v) => !v)}>
            <Plus className="h-4 w-4 mr-1" />
            Add new
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-100 shadow-sm">
        <table className="min-w-full divide-y divide-gray-100">
          <thead className="bg-gray-50">
            <tr>
              {columns.map((c) => (
                <th
                  key={c}
                  className="px-4 py-3 text-left text-xs font-semibold text-gray-500 capitalize tracking-wider"
                >
                  {c}
                </th>
              ))}
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-50">
            {showAdd && (
              <AddRow
                fields={addFields}
                columnCount={addFields.some((f) => f.col !== undefined) ? columns.length : undefined}
                onSave={async (vals) => {
                  await onAdd(vals);
                  setShowAdd(false);
                  onRefresh();
                }}
              />
            )}
            {loading && (
              <tr>
                <td colSpan={columns.length + 1} className="py-10 text-center">
                  <Spinner />
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td
                  colSpan={columns.length + 1}
                  className="py-10 text-center text-sm text-gray-400"
                >
                  No records found.
                </td>
              </tr>
            )}
            {!loading &&
              rows.map((row, i) => {
                const editing = editingRow === i;
                return (
                <tr key={i} className={`transition-colors ${editing ? "bg-indigo-50" : "hover:bg-gray-50"}`}>
                  {row.map((cell, j) => (
                    <td key={j} className="px-4 py-2.5 text-sm text-gray-700">
                      {editing && editCols.includes(j) ? (
                        editOptions?.[j] ? (
                          <select
                            value={editValues[j] ?? ""}
                            onChange={(e) => setEditValues((v) => ({ ...v, [j]: e.target.value }))}
                            className="w-full border border-indigo-300 rounded-md px-2 py-1 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300"
                          >
                            {/* Keep the row's current value selectable even if the list lacks it. */}
                            {!editOptions[j].some((o) => o.value === String(cell ?? "")) && (
                              <option value={String(cell ?? "")}>{String(cell ?? "")}</option>
                            )}
                            {editOptions[j].map((o) => (
                              <option key={o.value} value={o.value}>{o.label}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            autoFocus={j === editCols[0]}
                            value={editValues[j] ?? ""}
                            onChange={(e) => setEditValues((v) => ({ ...v, [j]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") saveEdit(i);
                              if (e.key === "Escape") setEditingRow(null);
                            }}
                            className="w-full border border-indigo-300 rounded-md px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                          />
                        )
                      ) : (
                        typeof cell === "string" && editCols.includes(j) ? nameCase(cell) : cell ?? "—"
                      )}
                    </td>
                  ))}
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {editing ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => saveEdit(i)}
                          disabled={savingEdit}
                          className="text-emerald-600 hover:text-emerald-800 disabled:opacity-40"
                          title="Save"
                        >
                          {savingEdit ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                        </button>
                        <button
                          onClick={() => setEditingRow(null)}
                          className="text-gray-400 hover:text-gray-600"
                          title="Cancel"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-3">
                        {onEdit && (
                          <button
                            onClick={() => {
                              setEditingRow(i);
                              setEditValues(Object.fromEntries(editCols.map((c) => [c, String(row[c] ?? "")])));
                            }}
                            className="text-indigo-600 hover:text-indigo-800"
                            title="Edit"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {onDelete && (
                          <button
                            onClick={() => handleDelete(i)}
                            disabled={deleting === i}
                            className="text-red-500 hover:text-red-700 disabled:opacity-40"
                            title="Remove"
                          >
                            {deleting === i ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Locations table (with inline edit support) ──────────

function LocationsTable({
  locs,
  loading,
  adminCardNo,
  compc,
  onRefresh,
}: {
  locs: Location[];
  loading: boolean;
  adminCardNo: string;
  compc: string;
  onRefresh: () => void;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [editLcode, setEditLcode] = useState<string | null>(null);
  const [editVals, setEditVals] = useState<{ descr: string; sname: string; regioncode: string; city: string }>({ descr: "", sname: "", regioncode: "", city: "" });
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  function startEdit(loc: Location) {
    setEditLcode(loc.lcode);
    setEditVals({ descr: loc.descr, sname: loc.sname, regioncode: loc.regioncode, city: loc.city });
    setEditError(null);
  }

  async function saveEdit() {
    if (!editVals.descr.trim()) { setEditError("Description is required"); return; }
    setSaving(true);
    setEditError(null);
    try {
      await updateLocation(adminCardNo, editLcode!, editVals.descr, editVals.sname || editVals.descr, editVals.regioncode, editVals.city, compc);
      setEditLcode(null);
      onRefresh();
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm text-gray-500">{locs.length} records</span>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => { setShowAdd((v) => !v); setEditLcode(null); }}>
            <Plus className="h-4 w-4 mr-1" />
            Add new
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-100 shadow-sm">
        <table className="min-w-full divide-y divide-gray-100">
          <thead className="bg-gray-50">
            <tr>
              {["Description", "Short Name", "Region", "City", "Employees", ""].map((c, i) => (
                <th key={i} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 capitalize tracking-wider">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-50">
            {showAdd && (
              <AddRow
                fields={[
                  { key: "descr",      label: "Description", placeholder: "e.g. Dhaka office" },
                  { key: "sname",      label: "Short name",  placeholder: "Optional", optional: true },
                  { key: "regioncode", label: "Region",      placeholder: "Optional", optional: true },
                  { key: "city",       label: "City",        placeholder: "e.g. Dhaka",        optional: true },
                ]}
                onSave={async (vals) => {
                  await addLocation(adminCardNo, vals.descr, vals.sname || vals.descr, vals.regioncode || "", vals.city || "", compc);
                  setShowAdd(false);
                  onRefresh();
                }}
              />
            )}
            {loading && (
              <tr><td colSpan={6} className="py-10 text-center"><Spinner /></td></tr>
            )}
            {!loading && locs.length === 0 && (
              <tr><td colSpan={6} className="py-10 text-center text-sm text-gray-400">No records found.</td></tr>
            )}
            {!loading && locs.map((loc) =>
              editLcode === loc.lcode ? (
                <tr key={loc.lcode} className="bg-indigo-50/60">
                  {(["descr", "sname", "regioncode", "city"] as const).map((field) => (
                    <td key={field} className="px-4 py-2">
                      <input
                        type="text"
                        value={editVals[field]}
                        onChange={(e) => setEditVals((v) => ({ ...v, [field]: e.target.value }))}
                        onKeyDown={(e) => e.key === "Enter" && saveEdit()}
                        className="w-full border border-indigo-200 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                      />
                    </td>
                  ))}
                  <td className="px-4 py-2 text-sm text-gray-500">{loc.emp_count ?? "—"}</td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={saveEdit}
                        disabled={saving}
                        className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-medium rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                      >
                        {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                        Save
                      </button>
                      <button onClick={() => setEditLcode(null)} className="p-1 text-gray-400 hover:text-gray-600">
                        <X className="h-4 w-4" />
                      </button>
                      {editError && <span className="text-xs text-red-500">{editError}</span>}
                    </div>
                  </td>
                </tr>
              ) : (
                <tr key={loc.lcode} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-2.5 text-sm text-gray-700">{nameCase(loc.descr || "—")}</td>
                  <td className="px-4 py-2.5 text-sm text-gray-500">{nameCase(loc.sname || "—")}</td>
                  <td className="px-4 py-2.5 text-sm text-gray-500">{nameCase(loc.regioncode || "—")}</td>
                  <td className="px-4 py-2.5 text-sm text-gray-500">{loc.city || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-gray-500">{loc.emp_count ?? "—"}</td>
                  <td className="px-4 py-2.5">
                    <button
                      onClick={() => startEdit(loc)}
                      className="flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-800 font-medium"
                    >
                      <Pencil className="h-3 w-3" />
                      Edit
                    </button>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Company logo upload (per company) ───────────────────

function CompanyLogoTab({ adminCardNo, compc, companyName }: { adminCardNo: string; compc: string; companyName: string }) {
  const [bust, setBust] = useState(() => Date.now());
  const [hasLogo, setHasLogo] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Re-probe when the active company changes.
  useEffect(() => { setHasLogo(true); setError(null); setOk(false); setBust(Date.now()); }, [compc]);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    if (!f || !compc) return;
    setUploading(true); setError(null); setOk(false);
    try {
      await uploadCompanyLogo(adminCardNo, compc, f);
      setHasLogo(true);
      setBust(Date.now());
      setOk(true);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  if (!compc) {
    return <p className="text-sm text-gray-400 py-6 text-center">Select a company first.</p>;
  }

  return (
    <div className="max-w-xl space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-gray-500">
        Upload the logo for <span className="font-semibold text-gray-800">{companyName || `Company ${compc}`}</span>.
        It appears on employee ID cards and payslips. Saved as
        <span className="font-mono normal-case text-gray-700"> {(companyName || "company").replace(/\s+/g, "_")}_logo</span>.
        Any colour or transparency is preserved.
      </p>

      <div className="flex items-center gap-6">
        <div className="h-28 w-44 rounded-xl border border-gray-200 bg-gray-50 flex items-center justify-center overflow-hidden p-2">
          {hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={companyLogoUrl(compc, bust)}
              alt=""
              onError={() => setHasLogo(false)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <div className="text-center text-gray-300">
              <ImageIcon className="h-8 w-8 mx-auto mb-1" />
              <span className="text-xs">No logo</span>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" onChange={onPick} className="hidden" />
          <Button onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Upload className="h-4 w-4 mr-1.5" />}
            {hasLogo ? "Replace Logo" : "Upload Logo"}
          </Button>
          <p className="text-xs text-gray-400">PNG, JPG, WEBP, GIF or SVG.</p>
          {ok && <p className="text-xs text-emerald-600">Logo updated.</p>}
          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>
      </div>
    </div>
  );
}

// ─── Main panel ───────────────────────────────────────────

export function SetupPanel({ adminCardNo }: { adminCardNo: string }) {
  const { activeCompany: topCompany, activeBranch: topBranch, user } = useAuth();
  const [groupId, setGroupId] = useState<string>("organization");
  const [tab, setTab] = useState<Tab>("departments");

  // Company / branch the master tables are shown for. Starts from the top bar
  // and follows it, but can be changed here without leaving Setup.
  const firstCompany = String(user?.company_list?.[0]?.code ?? "");
  const [compc, setCompc] = useState<string>(topCompany || firstCompany);
  const [brnch, setBrnch] = useState<string>(topCompany ? topBranch : "");
  useEffect(() => {
    setCompc(topCompany || firstCompany);
    setBrnch(topCompany ? topBranch : "");
  }, [topCompany, topBranch, firstCompany]);
  const branchOptions = useMemo(
    () => (user?.branch_list ?? []).filter((b) => !b.compc || String(b.compc) === String(compc)),
    [user?.branch_list, compc],
  );
  function changeCompany(c: string) {
    setCompc(c);
    // Branch codes are per company: keep the branch only if it exists there.
    setBrnch((b) => ((user?.branch_list ?? []).some((x) => x.code === b && (!x.compc || String(x.compc) === c)) ? b : ""));
  }
  // Shifts and roster defaults are stored per branch, so they always need one.
  useEffect(() => {
    if (BRANCH_REQUIRED.includes(tab) && !brnch && branchOptions.length) setBrnch(branchOptions[0].code);
  }, [tab, brnch, branchOptions]);

  // Data
  const [depts,  setDepts]  = useState<Department[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [desigs, setDesigs] = useState<Designation[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [shiftLov, setShiftLov] = useState<ShiftLov[]>([]);
  const [bgs,    setBgs]    = useState<BloodGroup[]>([]);
  const [locs,   setLocs]   = useState<Location[]>([]);
  const [empStatuses, setEmpStatuses] = useState<EmpStatus[]>([]);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [bankBranches, setBankBranches] = useState<BankBranch[]>([]);
  const [quals, setQuals] = useState<Qualification[]>([]);
  const [ivTypes, setIvTypes] = useState<InterviewType[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeMaster[]>([]);
  const [branchBank, setBranchBank] = useState("");   // selected bank for Bank Branches tab
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (t: Tab) => {
    setLoading(true);
    try {
      switch (t) {
        case "departments":  { const r = await fetchDepartmentsUsage(compc, brnch || undefined);  setDepts(r.items);  break; }
        case "designations": {
          // Grades are loaded alongside so the "filter by grade" dropdown works.
          const [r, g] = await Promise.all([
            fetchDesignationsUsage(compc, brnch || undefined),
            fetchGrades(compc),
          ]);
          setDesigs(r.items); setGrades(g.items); break;
        }
        case "shifts":       {
          const [r, l] = await Promise.all([
            fetchShifts(compc, brnch),
            fetchShiftLov(),
          ]);
          setShifts(r.items); setShiftLov(l.items); break;
        }
        // Blood groups, employee statuses and qualifications are global — not
        // filtered by the selected company/branch.
        case "blood_groups": { const r = await fetchBloodGroups();  setBgs(r.items);    break; }
        case "locations":    { const r = await fetchLocationsUsage(compc);             setLocs(r.items);   break; }
        case "emp_statuses": { const r = await fetchEmpStatuses(); setEmpStatuses(r.items); break; }
        case "qualifications": { const r = await fetchQualifications(); setQuals(r.items); break; }
        case "interview_types": { const r = await fetchInterviewTypes(compc, brnch); setIvTypes(r.items); break; }
        case "leave_types":  { const r = await fetchLeaveTypes(compc, brnch); setLeaveTypes(r.items); break; }
        case "banks":        { const r = await fetchBanks(compc); setBanks(r.items); break; }
        case "bank_branches": {
          const r = await fetchBanks(compc); setBanks(r.items);
          if (branchBank) { const b = await fetchBankBranches(branchBank); setBankBranches(b.items); }
          else setBankBranches([]);
          break;
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [compc, brnch, branchBank]);

  useEffect(() => { load(tab); }, [tab, load]);

  function switchTab(t: Tab) {
    setTab(t);
  }

  function selectGroup(g: SetupGroup) {
    setGroupId(g.id);
    setTab(g.tabs[0]);   // jump to the area's first master table
  }

  // ── Departments ──────────────────────────────────────────
  const deptTable = (
    <MasterTable
      columns={["Dept No", "Department Name", brnch ? "Employees (branch)" : "Employees"]}
      rows={depts.map((d) => [d.dept_no, d.dept_name, d.emp_count ?? 0])}
      loading={loading}
      onRefresh={() => load("departments")}
      addFields={[
        { key: "dept_name", label: "Department name", placeholder: "e.g. Human resources", col: 1 },
      ]}
      onAdd={async (v) => {
        await addDepartment(adminCardNo, v.dept_name, compc);
      }}
      onEdit={async (i, v) => { await updateDepartment(adminCardNo, depts[i].dept_no, v, compc); }}
      onDelete={async (i) => { await deleteDepartment(adminCardNo, depts[i].dept_no, compc); }}
    />
  );

  // ── Designations ─────────────────────────────────────────
  const [desigGradeFilter, setDesigGradeFilter] = useState("");
  const filteredDesigs = desigGradeFilter
    ? desigs.filter((d) => d.grade_cd === desigGradeFilter)
    : desigs;

  const desigTable = (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <label className="text-sm font-medium text-slate-600">Filter by grade:</label>
        <select
          value={desigGradeFilter}
          onChange={(e) => setDesigGradeFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-300"
        >
          <option value="">All grades</option>
          {grades.map((g) => (
            <option key={g.grade_cd} value={g.grade_cd}>{g.grade_cd} — {nameCase(g.descr ?? "")}</option>
          ))}
        </select>
        <span className="text-xs text-gray-400 ml-auto">
          Click the pencil on a row to edit its grade, description and PF FPO (e.g. 625 below manager, 300 manager &amp; above) — PF = (earned gross − FPO) ÷ 1.55 × 8.33%.
        </span>
      </div>
      <MasterTable
        columns={["Grade", "Desig Code", "Description", "PF FPO (Rs.)", brnch ? "Employees (branch)" : "Employees"]}
        rows={filteredDesigs.map((d) => [d.grade_cd, d.desg_cd, d.desg_desc, d.fpo_amount, d.emp_count ?? 0])}
        loading={loading}
        onRefresh={() => load("designations")}
        editColumns={[0, 2, 3]}
        editOptions={{ 0: grades.map((g) => ({ value: g.grade_cd, label: `${g.grade_cd} — ${g.descr}` })) }}
        onEdit={async (i, _v, vals) => {
          if (!vals[2]) throw new Error("Description is required");
          const n = vals[3] === "" ? 0 : Number(vals[3]);
          if (!Number.isFinite(n) || n < 0) throw new Error("Enter the FPO amount in rupees, e.g. 625 or 300 (0 to clear)");
          await updateDesignation(
            adminCardNo, filteredDesigs[i].desg_cd,
            { grade_cd: vals[0], desg_desc: vals[2], fpo_amount: String(n) }, compc,
          );
        }}
        onDelete={async (i) => { await deleteDesignation(adminCardNo, filteredDesigs[i].desg_cd, compc); }}
        addFields={[
          { key: "grade_cd",  label: "Grade code",   placeholder: "e.g. G1", col: 0 },
          { key: "desg_desc", label: "Designation",  placeholder: "e.g. Senior officer", col: 2 },
        ]}
        onAdd={async (v) => {
          await addDesignation(adminCardNo, v.grade_cd, v.desg_desc, compc);
        }}
      />
    </div>
  );

  // ── Shifts (per company + branch; LOV from HR_SHIFT, stored in SHIFT_HEAD) ──
  const shiftTable = (
    <ShiftsSection
      shifts={shifts}
      lov={shiftLov}
      loading={loading}
      adminCardNo={adminCardNo}
      compc={compc}
      brnch={brnch}
      onRefresh={() => load("shifts")}
    />
  );

  // ── Blood Groups (global) ────────────────────────────────
  const bgTable = (
    <MasterTable
      columns={["ID", "Blood Group"]}
      rows={bgs.map((b) => [b.pk, b.blood_group])}
      loading={loading}
      onRefresh={() => load("blood_groups")}
      addFields={[
        { key: "blood_group", label: "Blood group", placeholder: "e.g. AB+" },
      ]}
      onAdd={async (v) => {
        await addBloodGroup(adminCardNo, v.blood_group);
      }}
      onEdit={async (i, v) => { await updateBloodGroup(adminCardNo, bgs[i].pk, v, compc); }}
      onDelete={async (i) => { await deleteBloodGroup(adminCardNo, bgs[i].pk, compc); }}
    />
  );

  // ── Locations (branches, per company) ────────────────────
  const locationTable = (
    <LocationsTable
      locs={locs}
      loading={loading}
      adminCardNo={adminCardNo}
      compc={compc}
      onRefresh={() => load("locations")}
    />
  );

  // ── Employee Status (global) ─────────────────────────────
  const empStatusTable = (
    <MasterTable
      columns={["Code", "Description"]}
      rows={empStatuses.map((s) => [s.emp_status, nameCase(s.descr ?? "")])}
      loading={loading}
      onRefresh={() => load("emp_statuses")}
      addFields={[{ key: "descr", label: "Status", placeholder: "e.g. Permanent" }]}
      onAdd={async (v) => { await addEmpStatus(adminCardNo, v.descr, compc); }}
      onEdit={async (i, v) => { await updateEmpStatus(adminCardNo, empStatuses[i].emp_status, v, compc); }}
      onDelete={async (i) => { await deleteEmpStatus(adminCardNo, empStatuses[i].emp_status, compc); }}
    />
  );

  // ── Qualifications (global, HR_QUICK_DTL 'DEGREE') ──────────
  const qualTable = (
    <MasterTable
      columns={["Code", "Qualification"]}
      rows={quals.map((q) => [q.code, q.descr])}
      loading={loading}
      onRefresh={() => load("qualifications")}
      addFields={[{ key: "descr", label: "Qualification", placeholder: "e.g. BACHELOR OF SCIENCE" }]}
      onAdd={async (v) => { await addQualification(adminCardNo, v.descr, compc); }}
      editColumn={1}
      onEdit={async (i, v) => { await updateQualification(adminCardNo, quals[i].code, v, compc); }}
      onDelete={async (i) => { await deleteQualification(adminCardNo, quals[i].code, compc); }}
    />
  );

  // ── Interview Types (per company; global defaults are shared/read-only) ──
  const ivTypeTable = (
    <MasterTable
      columns={["Interview Type", "Scope"]}
      rows={ivTypes.map((t) => [nameCase(t.descr ?? ""), t.compc == null ? "Default (all companies)" : "This company"])}
      loading={loading}
      onRefresh={() => load("interview_types")}
      addFields={[{ key: "descr", label: "Interview type", placeholder: "e.g. Panel discussion" }]}
      onAdd={async (v) => { await addInterviewType(adminCardNo, v.descr, compc); }}
      editColumn={0}
      onEdit={async (i, v) => { await updateInterviewType(adminCardNo, ivTypes[i].type_id, v, compc); }}
      onDelete={async (i) => { await deleteInterviewType(adminCardNo, ivTypes[i].type_id, compc); }}
    />
  );

  // ── Banks (per company) ──────────────────────────────────
  const bankTable = (
    <MasterTable
      columns={["Code", "Bank Name"]}
      rows={banks.map((b) => [b.bnkcode, nameCase(b.bnkname ?? "")])}
      loading={loading}
      onRefresh={() => load("banks")}
      addFields={[{ key: "bnkname", label: "Bank name", placeholder: "e.g. HBL" }]}
      onAdd={async (v) => { await addBank(adminCardNo, v.bnkname, compc); }}
      onEdit={async (i, v) => { await updateBank(adminCardNo, banks[i].bnkcode, v, compc); }}
      onDelete={async (i) => { await deleteBank(adminCardNo, banks[i].bnkcode, compc); }}
    />
  );

  // ── Bank Branches (per company, under a selected bank) ───
  const bankBranchTable = (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <label className="text-sm font-medium text-slate-600">Bank:</label>
        <select
          value={branchBank}
          onChange={(e) => setBranchBank(e.target.value)}
          className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-300"
        >
          <option value="">Select bank</option>
          {banks.map((b) => <option key={b.bnkcode} value={b.bnkcode}>{nameCase(b.bnkname ?? "")}</option>)}
        </select>
      </div>
      {branchBank ? (
        <MasterTable
          columns={["Branch Code", "Branch Name"]}
          rows={bankBranches.map((b) => [b.brncode, b.brnname])}
          loading={loading}
          onRefresh={() => load("bank_branches")}
          addFields={[{ key: "brnname", label: "Branch name", placeholder: "e.g. Main branch" }]}
          onAdd={async (v) => { await addBankBranch(adminCardNo, branchBank, v.brnname, compc); }}
          onEdit={async (i, v) => { await updateBankBranch(adminCardNo, branchBank, bankBranches[i].brncode, v, compc); }}
          onDelete={async (i) => { await deleteBankBranch(adminCardNo, branchBank, bankBranches[i].brncode, compc); }}
        />
      ) : (
        <p className="text-sm text-gray-400 py-6 text-center">Select a bank to manage its branches.</p>
      )}
    </div>
  );

  // ── Leave types (per company + branch; the standard set is shared) ──
  const leaveTypeTable = (
    <LeaveTypesSection
      items={leaveTypes}
      loading={loading}
      adminCardNo={adminCardNo}
      compc={compc}
      brnch={brnch}
      onRefresh={() => load("leave_types")}
    />
  );

  const contentMap: Record<Tab, React.ReactNode> = {
    departments:  deptTable,
    designations: desigTable,
    shifts:       shiftTable,
    // Self-contained: it loads and saves its own data, so it needs no entry in
    // the fetch switch above.
    roster_defaults: (
      <RosterDefaultPanel
        adminCardNo={adminCardNo}
        compc={compc || undefined}
        brnch={brnch || undefined}
      />
    ),
    // Self-contained like roster_defaults: loads and saves its own data.
    holidays: (
      <HolidaysPanel
        adminCardNo={adminCardNo}
        compc={compc || undefined}
        brnch={brnch || undefined}
      />
    ),
    blood_groups: bgTable,
    locations:    locationTable,
    emp_statuses: empStatusTable,
    qualifications: qualTable,
    interview_types: ivTypeTable,
    leave_types:  leaveTypeTable,
    banks:        bankTable,
    bank_branches: bankBranchTable,
    company_logo: (
      <CompanyLogoTab
        adminCardNo={adminCardNo}
        compc={compc}
        companyName={user?.company_list?.find((c) => String(c.code) === compc)?.name ?? ""}
      />
    ),
  };

  const group = GROUPS.find((g) => g.id === groupId) ?? GROUPS[0];
  const activeTab = group.tabs.includes(tab) ? tab : group.tabs[0];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center gap-2">
        <Settings className="h-5 w-5 text-indigo-500" />
        <h2 className="text-lg font-bold text-ink">Setup — master tables</h2>
        <span className="text-xs text-gray-400 ml-2">HR admin only</span>
      </div>

      {/* Level 1 — area cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {GROUPS.map((g) => {
          const Icon = g.icon;
          const active = g.id === groupId;
          return (
            <button key={g.id} onClick={() => selectGroup(g)}
              className={`text-left rounded-2xl border p-3.5 transition-all ${
                active
                  ? "border-indigo-300 bg-indigo-50/70 shadow-sm ring-1 ring-indigo-200"
                  : "border-gray-200 bg-white hover:border-indigo-200 hover:bg-gray-50"
              }`}>
              <div className="flex items-center gap-2">
                <span className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${active ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-500"}`}>
                  <Icon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className={`text-sm font-semibold leading-tight ${active ? "text-indigo-700" : "text-gray-800"}`}>{g.label}</p>
                  <p className="text-[11px] text-gray-400">{g.tabs.length} {g.tabs.length === 1 ? "table" : "tables"}</p>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Level 2 — master tables within the chosen area */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-500 hidden sm:flex items-center gap-1">
          {group.label} <ChevronRight className="h-3 w-3" />
        </span>
        {group.tabs.length > 1 ? (
          <div className="flex flex-wrap gap-1 p-1 bg-gray-100 rounded-xl">
            {group.tabs.map((t) => (
              <button key={t} onClick={() => switchTab(t)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                  activeTab === t ? "bg-white text-indigo-700 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}>
                {TAB_LABEL[t]}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-sm font-semibold text-ink">{TAB_LABEL[group.tabs[0]]}</span>
        )}
        <span className="text-xs text-slate-500 ml-auto hidden md:block">{group.desc}</span>
      </div>

      {/* Company / branch filter for the open master table */}
      {!GLOBAL_TABS.includes(activeTab) ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-gray-50/70 px-3 py-2">
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <span className="font-medium">Company</span>
            <select value={compc} onChange={(e) => changeCompany(e.target.value)}
              className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-300">
              {(user?.company_list ?? []).map((c) => <option key={c.code} value={String(c.code)}>{c.name}</option>)}
            </select>
          </label>
          {BRANCH_TABS.includes(activeTab) && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <span className="font-medium">Branch</span>
              <select value={brnch} onChange={(e) => setBrnch(e.target.value)}
                className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-300">
                {!BRANCH_REQUIRED.includes(activeTab) && <option value="">All branches</option>}
                {branchOptions.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
              </select>
            </label>
          )}
          {(activeTab === "departments" || activeTab === "designations") && (
            <span className="text-xs text-slate-500">
              {brnch
                ? "Showing only those used by active employees of this branch. Pick \"All branches\" to see (and add to) the full company list."
                : "Departments and designations belong to the whole company; Employees counts its active staff."}
            </span>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-500">{TAB_LABEL[activeTab]} are shared by all companies and branches.</p>
      )}

      {/* Content */}
      <div>{contentMap[activeTab]}</div>
    </div>
  );
}
