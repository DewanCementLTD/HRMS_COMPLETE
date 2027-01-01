"use client";

import { initCap } from "@/lib/textCase";
import { useState, useMemo, useCallback, useEffect, Fragment } from "react";
import { Clock, Search, RefreshCw, Download, Calendar, Users, FileText } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useAuth } from "@/context/AuthContext";
import { printTablePdf } from "@/lib/printTable";
import { getStatusColor, getAttendanceRowTint, toLocalYmd } from "@/lib/utils";
import {
  fetchBulkAttendance, fetchAttendanceDetails,
  type BulkAttendanceRow, type AttendanceDetailRow,
} from "@/services/attendanceService";

type Mode = "summary" | "details";
/** Daily-details status filter. "present" groups Present + Late + Half Day —
 *  i.e. everyone who actually turned up — while "late"/"absent" narrow further. */
type StatusTab = "all" | "present" | "late" | "absent";

const STATUS_TABS: { key: StatusTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "present", label: "Present" },
  { key: "late", label: "Late" },
  { key: "absent", label: "Absent" },
];

function matchesStatusTab(r: AttendanceDetailRow, tab: StatusTab): boolean {
  if (tab === "all") return true;
  if (tab === "late") return !!r.is_late;
  if (tab === "absent") return !!r.is_absent;
  // "present" = turned up in any form (Present / Late / Half Day), i.e. not absent
  // and has an actual punch. Rows with only a check-out still count as attended.
  return !r.is_absent && (!!r.in_time || !!r.out_time);
}

function todayStr() { return toLocalYmd(new Date()); }
function presetRange(p: string): { from: string; to: string } {
  const t = new Date();
  const iso = (d: Date) => toLocalYmd(d);
  if (p === "today") return { from: iso(t), to: iso(t) };
  if (p === "week") {
    const s = new Date(t); s.setDate(t.getDate() - t.getDay());
    return { from: iso(s), to: iso(t) };
  }
  if (p === "paycycle") {
    // 26th of prev month → 25th of this month
    const start = new Date(t.getFullYear(), t.getMonth() - (t.getDate() < 26 ? 1 : 0), 26);
    const end = new Date(t.getFullYear(), t.getMonth() + (t.getDate() < 26 ? 0 : 1), 25);
    return { from: iso(start), to: iso(end) };
  }
  // month
  return { from: iso(new Date(t.getFullYear(), t.getMonth(), 1)), to: iso(t) };
}

/** "CL 2 · ML 1" — the leave days of a summary row by type. */
function leaveBreakdown(r: BulkAttendanceRow): string {
  return Object.entries(r.leave_by_type ?? {})
    .map(([type, days]) => `${type} ${days}`)
    .join(" · ");
}

function csvEscape(v: unknown) {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function downloadCsv(headers: string[], rows: string[][], filename: string) {
  const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob(["﻿" + initCap(csv)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function AttendancePanel({ adminCardNo }: { adminCardNo: string }) {
  const { activeCompany, activeBranch, user } = useAuth();
  const [mode, setMode] = useState<Mode>("summary");
  const init = presetRange("month");
  const [from, setFrom] = useState(init.from);
  const [to, setTo] = useState(init.to);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<BulkAttendanceRow[]>([]);
  const [details, setDetails] = useState<AttendanceDetailRow[]>([]);
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  const [groupByBranch, setGroupByBranch] = useState(true);

  const load = useCallback(async (m: Mode, f: string, t: string) => {
    setLoading(true);
    setError(null);
    try {
      const c = activeCompany || undefined;
      const b = activeBranch || undefined;
      if (m === "summary") {
        const r = await fetchBulkAttendance(adminCardNo, f, t, c, b);
        setSummary(r.items || []);
      } else {
        const r = await fetchAttendanceDetails(adminCardNo, f, t, c, b);
        setDetails(r.items || []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load attendance");
    } finally {
      setLoading(false);
    }
  }, [adminCardNo, activeCompany, activeBranch]);

  // Load on mount, on mode change, and when company/branch changes.
  useEffect(() => { load(mode, from, to); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [mode, activeCompany, activeBranch]);

  function applyPreset(p: string) {
    const r = presetRange(p);
    setFrom(r.from); setTo(r.to);
    load(mode, r.from, r.to);
  }

  const filteredSummary = useMemo(() => {
    if (!query.trim()) return summary;
    const q = query.toLowerCase();
    return summary.filter((r) =>
      r.name?.toLowerCase().includes(q) || r.empcode?.toLowerCase().includes(q) ||
      r.atdtcard?.toLowerCase().includes(q) || r.dept_name?.toLowerCase().includes(q) ||
      r.designation?.toLowerCase().includes(q));
  }, [summary, query]);

  const filteredDetails = useMemo(() => {
    const q = query.trim().toLowerCase();
    return details.filter((r) => {
      if (!matchesStatusTab(r, statusTab)) return false;
      if (!q) return true;
      return (
        r.name?.toLowerCase().includes(q) || r.atdtcard?.toLowerCase().includes(q) ||
        r.card_no?.toLowerCase().includes(q) || r.branch_name?.toLowerCase().includes(q) ||
        r.dept_name?.toLowerCase().includes(q) || r.designation?.toLowerCase().includes(q)
      );
    });
  }, [details, query, statusTab]);

  /** Counts for the status tabs — always over the whole loaded set (not the
   *  current tab), so the tab labels act as an at-a-glance daily headcount. */
  const statusCounts = useMemo(() => ({
    all: details.length,
    present: details.filter((r) => matchesStatusTab(r, "present")).length,
    late: details.filter((r) => matchesStatusTab(r, "late")).length,
    absent: details.filter((r) => matchesStatusTab(r, "absent")).length,
  }), [details]);

  /** Rows grouped by branch, preserving the backend's branch-ordered sort. */
  const detailGroups = useMemo(() => {
    if (!groupByBranch) return [["", filteredDetails]] as [string, AttendanceDetailRow[]][];
    const map = new Map<string, AttendanceDetailRow[]>();
    for (const r of filteredDetails) {
      const key = r.branch_name || "— No branch —";
      const list = map.get(key);
      if (list) list.push(r); else map.set(key, [r]);
    }
    return [...map.entries()];
  }, [filteredDetails, groupByBranch]);

  function exportCsv() {
    if (mode === "summary") {
      downloadCsv(
        ["Empcode", "Name", "ATDT", "Department", "Designation", "Present", "Absent", "Late", "Half Day", "Leave", "Leave Detail", "Total Days"],
        filteredSummary.map((r) => [
          r.empcode, r.name ?? "", r.atdtcard ?? "", r.dept_name ?? "", r.designation ?? "",
          String(r.present_days), String(r.absent_days),
          String(r.late_days), String(r.half_days), String(r.leave_days ?? 0),
          leaveBreakdown(r), String(r.total_days),
        ]),
        `attendance-summary-${from}_to_${to}.csv`,
      );
    } else {
      downloadCsv(
        ["Branch", "Department", "Designation", "Name", "Card", "ATDT", "Date", "Day", "Duty In", "Duty Out", "In Time", "Out Time", "Status", "Remarks"],
        filteredDetails.map((r) => [
          r.branch_name ?? "", r.dept_name ?? "", r.designation ?? "",
          r.name ?? "", r.card_no ?? "", r.atdtcard ?? "", r.roster_date, r.day_name ?? "",
          r.duty_in ?? "", r.duty_out ?? "", r.in_time ?? "", r.out_time ?? "", r.status ?? "",
        r.remarks ?? "",
        ]),
        `attendance-${statusTab}-${from}_to_${to}.csv`,
      );
    }
  }

  function exportPdf() {
    const company = user?.selected_company?.name;
    const meta = `From ${from} to ${to}`;
    if (mode === "summary") {
      printTablePdf({
        companyName: company, title: "Attendance summary", meta, landscape: true,
        columns: ["Empcode", "Name", "ATDT", "Department", "Designation",
          { header: "Present", align: "right" }, { header: "Absent", align: "right" },
          { header: "Late", align: "right" }, { header: "Half day", align: "right" },
          { header: "Leave", align: "right" }, { header: "Total days", align: "right" }],
        rows: filteredSummary.map((r) => [
          r.empcode, r.name ?? "", r.atdtcard ?? "", r.dept_name ?? "", r.designation ?? "",
          String(r.present_days), String(r.absent_days),
          String(r.late_days), String(r.half_days),
          r.leave_days ? `${r.leave_days} (${leaveBreakdown(r)})` : "0", String(r.total_days),
        ]),
      });
    } else {
      const tabLabel = STATUS_TABS.find((t) => t.key === statusTab)?.label ?? "All";
      printTablePdf({
        companyName: company,
        title: `Attendance — ${tabLabel}${statusTab === "all" ? " (Daily Details)" : ""}`,
        meta, landscape: true,
        columns: ["Branch", "Department", "Designation", "Name", "ATDT", "Date", "Duty In", "In Time", "Out Time", "Status", "Remarks"],
        rows: filteredDetails.map((r) => [
          r.branch_name ?? "", r.dept_name ?? "", r.designation ?? "", r.name ?? "", r.atdtcard || r.card_no || "",
          r.roster_date, r.duty_in ?? "", r.in_time ?? "", r.out_time ?? "", r.status ?? "",
          // Leave type + reason, "Absent", or the roster remark.
          r.remarks ?? r.leave_remarks ?? r.roster_remarks ?? "",
        ]),
      });
    }
  }

  const count = mode === "summary" ? filteredSummary.length : filteredDetails.length;

  return (
    <div className="bg-white rounded-2xl border border-line p-4 sm:p-6 shadow-sm">
      {/* Header + mode toggle */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-indigo-600" />
          <h2 className="text-lg font-semibold text-gray-900">Attendance</h2>
        </div>
        <div className="flex items-center gap-1 p-1 bg-gray-100 rounded-xl text-sm ml-auto">
          <button onClick={() => setMode("summary")}
            className={`px-3 py-1.5 rounded-lg font-medium transition-all ${mode === "summary" ? "bg-white text-indigo-700 shadow-sm" : "text-gray-500 hover:text-gray-800"}`}>
            Summary
          </button>
          <button onClick={() => setMode("details")}
            className={`px-3 py-1.5 rounded-lg font-medium transition-all ${mode === "details" ? "bg-white text-indigo-700 shadow-sm" : "text-gray-500 hover:text-gray-800"}`}>
            Daily details
          </button>
        </div>
      </div>

      {/* Presets + date range */}
      <div className="flex flex-wrap gap-2 mb-3">
        {[["Today", "today"], ["This Week", "week"], ["This Month", "month"], ["Pay Cycle (26–25)", "paycycle"]].map(([label, p]) => (
          <button key={p} onClick={() => applyPreset(p)}
            className="px-3 py-1.5 text-sm rounded-lg border border-gray-200 hover:border-indigo-400 hover:text-indigo-700 transition-colors">
            <Calendar className="h-3.5 w-3.5 inline mr-1" />{label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div>
          <label className="text-xs font-medium text-gray-500 mb-1 block">From</label>
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        </div>
        <div>
          <label className="text-xs font-medium text-gray-500 mb-1 block">To</label>
          <input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300" />
        </div>
        <Button size="sm" onClick={() => load(mode, from, to)} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Load
        </Button>
        <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 w-60">
          <Search className="h-4 w-4 text-gray-400 shrink-0" />
          <input className="bg-transparent text-sm outline-none w-full placeholder:text-gray-400"
            placeholder="Filter name / code…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {count > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={exportCsv}>
              <Download className="h-4 w-4 mr-1.5" /> CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={exportPdf}>
              <FileText className="h-4 w-4 mr-1.5" /> PDF
            </Button>
          </div>
        )}
      </div>

      {/* Present / Late / Absent tabs + branch grouping — daily details only */}
      {mode === "details" && (
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="flex items-center gap-1 p-1 bg-gray-100 rounded-xl text-sm">
            {STATUS_TABS.map((t) => (
              <button key={t.key} onClick={() => setStatusTab(t.key)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                  statusTab === t.key ? "bg-white text-indigo-700 shadow-sm" : "text-gray-500 hover:text-gray-800"}`}>
                {t.label}
                <span className={`ml-1.5 text-xs font-semibold ${
                  t.key === "absent" ? "text-red-500"
                  : t.key === "late" ? "text-yellow-600"
                  : t.key === "present" ? "text-emerald-600" : "text-gray-400"}`}>
                  {statusCounts[t.key]}
                </span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer select-none">
            <input type="checkbox" checked={groupByBranch} onChange={(e) => setGroupByBranch(e.target.checked)}
              className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-400" />
            Group by branch
          </label>
        </div>
      )}

      {error && <div className="mb-3 p-2.5 rounded-lg bg-red-50 border border-red-100 text-sm text-red-600">{error}</div>}

      {loading ? (
        <div className="py-12 flex justify-center"><Spinner /></div>
      ) : count === 0 ? (
        <div className="py-12 text-center text-gray-400">
          <Users className="h-8 w-8 mx-auto mb-2" />
          No attendance for the selected period.
        </div>
      ) : mode === "summary" ? (
        <div className="overflow-x-auto rounded-xl border border-gray-100">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs capitalize">
              <tr>
                <th className="px-3 py-2 text-left">Name</th>
                <th className="px-3 py-2 text-left">Empcode</th>
                <th className="px-3 py-2 text-left">Department</th>
                <th className="px-3 py-2 text-left">Designation</th>
                <th className="px-3 py-2 text-right">Present</th>
                <th className="px-3 py-2 text-right">Absent</th>
                <th className="px-3 py-2 text-right">Late</th>
                <th className="px-3 py-2 text-right">Half day</th>
                <th className="px-3 py-2 text-right">Leave</th>
                <th className="px-3 py-2 text-right">Days</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredSummary.map((r) => (
                <tr key={r.empcode} className="hover:bg-gray-50">
                  <td className="px-3 py-2 font-medium text-gray-900">{r.name || "—"}</td>
                  <td className="px-3 py-2 font-mono text-gray-500">{r.empcode}</td>
                  <td className="px-3 py-2 text-gray-600">{r.dept_name || "—"}</td>
                  <td className="px-3 py-2 text-gray-600">{r.designation || "—"}</td>
                  <td className="px-3 py-2 text-right font-semibold text-emerald-600">{r.present_days}</td>
                  <td className="px-3 py-2 text-right font-semibold text-red-500">{r.absent_days}</td>
                  <td className="px-3 py-2 text-right font-semibold text-yellow-600">{r.late_days}</td>
                  <td className="px-3 py-2 text-right font-semibold text-orange-600">{r.half_days}</td>
                  <td className="px-3 py-2 text-right" title={leaveBreakdown(r) || undefined}>
                    <span className="font-semibold text-indigo-700">{r.leave_days ?? 0}</span>
                    {!!r.leave_days && (
                      <span className="block text-[11px] text-indigo-500 whitespace-nowrap">{leaveBreakdown(r)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-700">{r.total_days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-100">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs capitalize">
              <tr>
                {!groupByBranch && <th className="px-3 py-2 text-left">Branch</th>}
                <th className="px-3 py-2 text-left">Name</th>
                <th className="px-3 py-2 text-left">Department</th>
                <th className="px-3 py-2 text-left">Designation</th>
                <th className="px-3 py-2 text-left">Card / ATDT</th>
                <th className="px-3 py-2 text-left">Date</th>
                <th className="px-3 py-2 text-left">Duty in</th>
                <th className="px-3 py-2 text-left">Check in</th>
                <th className="px-3 py-2 text-left">Check out</th>
                <th className="px-3 py-2 text-left">Status</th>
                <th className="px-3 py-2 text-left">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {detailGroups.map(([branch, rows]) => (
                <Fragment key={branch || "__all__"}>
                  {groupByBranch && (
                    <tr className="bg-indigo-50/70">
                      <td colSpan={10} className="px-3 py-1.5 text-xs font-semibold text-indigo-800 capitalize tracking-wide">
                        {branch}
                        <span className="ml-2 font-normal text-indigo-500">
                          {rows.length} employee{rows.length > 1 ? "s" : ""}
                        </span>
                      </td>
                    </tr>
                  )}
                  {rows.map((r, i) => {
                    const incomplete = r.in_time && !r.out_time;
                    const tint = getAttendanceRowTint(r.status);
                    return (
                      <tr key={`${r.atdtcard || r.card_no}-${r.roster_date}-${i}`}
                          className={tint || "hover:bg-gray-50"}>
                        {!groupByBranch && (
                          <td className="px-3 py-2 text-gray-600">{r.branch_name || "—"}</td>
                        )}
                        <td className="px-3 py-2 font-medium text-gray-900">{r.name || "—"}</td>
                        <td className="px-3 py-2 text-gray-600">{r.dept_name || "—"}</td>
                        <td className="px-3 py-2 text-gray-600">{r.designation || "—"}</td>
                        <td className="px-3 py-2 text-gray-500">{r.atdtcard || r.card_no || "—"}</td>
                        <td className="px-3 py-2 text-gray-600">{r.roster_date}</td>
                        <td className="px-3 py-2 text-gray-400">{r.duty_in || "—"}</td>
                        <td className="px-3 py-2 font-semibold text-gray-800">
                          {r.in_time || (r.out_time
                            ? <span className="text-gray-400 font-normal italic">no check-in</span>
                            : "—")}
                        </td>
                        <td className="px-3 py-2 font-semibold">
                          {r.out_time || (incomplete ? <span className="text-amber-600">Waiting</span> : "—")}
                        </td>
                        <td className="px-3 py-2">
                          {r.status && (
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                              r.is_leave ? "bg-indigo-100 text-indigo-800" : getStatusColor(r.status)
                            }`}>
                              {r.status}
                            </span>
                          )}
                        </td>
                        {/* Leave type + the employee's reason, "Absent", or the
                            roster's own remark — all from TMS_DUTY_ROSTER_V. */}
                        <td className={`px-3 py-2 max-w-[240px] ${r.is_leave ? "text-indigo-700" : "text-gray-600"}`}>
                          {r.remarks || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {count > 0 && <p className="mt-2 text-xs text-gray-400">{count} row{count > 1 ? "s" : ""}</p>}
    </div>
  );
}
