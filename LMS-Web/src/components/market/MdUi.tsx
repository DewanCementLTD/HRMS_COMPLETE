"use client";

import { useEffect, useState } from "react";
import { Download, FileText } from "lucide-react";
import { useAccess } from "@/components/layout/access-context";
import { NoAccess } from "@/components/layout/NoAccess";
import { Spinner } from "@/components/ui/Spinner";
import { Button } from "@/components/ui/Button";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { useAuth } from "@/context/AuthContext";
import { companyLogoUrl } from "@/components/ui/CompanyLogo";
import { downloadTableCsv, printTablePdf, type TableExport } from "@/lib/printTable";
import { mdApi, type FilterLists, type MdFilters, type Num } from "@/services/marketDataService";

// Shared pieces of the Market Data screens (YDC). Rights: module MD in HRMS Admin.

/** Blank is "-", zero is "0" (never mix them up). */
export const fmt = (n: Num | undefined, dp = 0) =>
  n == null ? "-" : n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: 2 });
/** CSV keeps blank empty, so a file never turns "not recorded" into 0. */
export const csvNum = (n: Num | undefined) => (n == null ? "" : n);

export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Local "YYYY-MM-DD HH:mm" for files. */
export const fileTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
export const fmtTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-";

/** Renders the page only for users with view on this MD screen; else the "No access" page. */
export function MdGate({ screen, children }: { screen: string; children: React.ReactNode }) {
  const access = useAccess();
  if (access.loading) return <div className="py-24 flex justify-center"><Spinner /></div>;
  if (!access.rbac || !access.can("MD", screen, "view")) return <NoAccess />;
  return <>{children}</>;
}

/** Filter lists; reports keep only companies with Market Data set up (`allCompanies` for the lists screen). */
export function useFilterLists(allCompanies = false) {
  const [lists, setLists] = useState<FilterLists | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    mdApi.filters()
      .then((l) => setLists(allCompanies ? l : { ...l, companies: l.companies.filter((c) => c.has_market_data) }))
      .catch((e) => setError(e.message));
  }, [allCompanies]);
  return { lists, error };
}

type FilterKey = "compc" | "date" | "range" | "empcode" | "market_id" | "retailer_id" | "brand_id" | "period";

/** Company, date(s), employee, market, retailer and brand pickers. Lists narrow to the chosen company / market. */
export function MdFilterBar({
  value, onChange, lists, show,
}: {
  value: MdFilters; onChange: (f: MdFilters) => void; lists: FilterLists | null; show: FilterKey[];
}) {
  const set = (patch: Partial<MdFilters>) => onChange({ ...value, ...patch });
  const inCo = <T extends { compc: string }>(xs: T[] = []) => (value.compc ? xs.filter((x) => x.compc === value.compc) : xs);
  const markets = inCo(lists?.markets);
  const retailers = inCo(lists?.retailers).filter((r) => !value.market_id || String(r.market_id) === value.market_id);
  const co = (c: string) => (!value.compc && (lists?.companies.length ?? 0) > 1 ? ` (${c})` : "");
  const date = "px-3 py-2 rounded-xl border border-gray-300 bg-white text-sm";
  return (
    <div className="flex flex-wrap items-end gap-3 mb-4">
      {show.includes("compc") && (lists?.companies.length ?? 0) > 1 && (
        <SearchableSelect
          className="w-56" label="Company" value={value.compc ?? ""} placeholder="All my companies"
          options={(lists?.companies ?? []).map((c) => ({ value: c.compc, label: c.name }))}
          onChange={(v) => set({ compc: v || undefined, market_id: undefined, retailer_id: undefined, brand_id: undefined, empcode: undefined })}
        />
      )}
      {show.includes("date") && (
        <label className="text-sm font-medium text-gray-700 space-y-1.5">
          <span className="block">Date</span>
          <input type="date" className={date} value={value.date ?? ""} onChange={(e) => set({ date: e.target.value || localToday() })} />
        </label>
      )}
      {show.includes("range") && (
        <>
          <label className="text-sm font-medium text-gray-700 space-y-1.5">
            <span className="block">From</span>
            <input type="date" className={date} value={value.date_from ?? ""} onChange={(e) => set({ date_from: e.target.value || undefined })} />
          </label>
          <label className="text-sm font-medium text-gray-700 space-y-1.5">
            <span className="block">To</span>
            <input type="date" className={date} value={value.date_to ?? ""} onChange={(e) => set({ date_to: e.target.value || undefined })} />
          </label>
        </>
      )}
      {show.includes("period") && (
        <label className="text-sm font-medium text-gray-700 space-y-1.5">
          <span className="block">Group by</span>
          <select className={date} value={value.period ?? "week"} onChange={(e) => set({ period: e.target.value as MdFilters["period"] })}>
            <option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
          </select>
        </label>
      )}
      {show.includes("empcode") && (
        <SearchableSelect
          className="w-56" label="Employee" value={value.empcode ?? ""} placeholder="All employees"
          options={inCo(lists?.employees).map((e) => ({ value: e.empcode, label: `${e.name ?? e.empcode} (${e.empcode})` }))}
          onChange={(v) => set({ empcode: v || undefined })}
        />
      )}
      {show.includes("market_id") && (
        <SearchableSelect
          className="w-52" label="Market" value={value.market_id ?? ""} placeholder="All markets"
          options={markets.map((m) => ({ value: m.id, label: `${m.name}${m.city_name ? `, ${m.city_name}` : ""}${m.active ? "" : " (inactive)"}${co(m.compc)}` }))}
          onChange={(v) => set({ market_id: v || undefined, retailer_id: undefined })}
        />
      )}
      {show.includes("retailer_id") && (
        <SearchableSelect
          className="w-52" label="Retailer" value={value.retailer_id ?? ""} placeholder="All retailers"
          options={retailers.map((r) => ({ value: r.id, label: `${r.name}${r.active ? "" : " (inactive)"}${co(r.compc)}` }))}
          onChange={(v) => set({ retailer_id: v || undefined })}
        />
      )}
      {show.includes("brand_id") && (
        <SearchableSelect
          className="w-48" label="Brand" value={value.brand_id ?? ""} placeholder="All brands"
          options={inCo(lists?.brands).map((b) => ({ value: b.id, label: `${b.name}${b.active ? "" : " (inactive)"}${co(b.compc)}` }))}
          onChange={(v) => set({ brand_id: v || undefined })}
        />
      )}
    </div>
  );
}

/** "Company: X · From … · Market: Y" for the PDF / CSV heading. */
export function filtersMeta(f: MdFilters, lists: FilterLists | null) {
  const name = <T extends { name: string | null }>(xs: T[] | undefined, pick: (x: T) => boolean) => xs?.find(pick)?.name ?? "";
  return [
    f.date && `Date: ${f.date}`,
    f.date_from && `From: ${f.date_from}`,
    f.date_to && `To: ${f.date_to}`,
    f.empcode && `Employee: ${name(lists?.employees, (e) => e.empcode === f.empcode) || f.empcode}`,
    f.market_id && `Market: ${name(lists?.markets, (m) => String(m.id) === f.market_id)}`,
    f.retailer_id && `Retailer: ${name(lists?.retailers, (r) => String(r.id) === f.retailer_id)}`,
    f.brand_id && `Brand: ${name(lists?.brands, (b) => String(b.id) === f.brand_id)}`,
    f.period && `Period: ${f.period}`,
  ].filter(Boolean).join("  ·  ") || "All records";
}

/** Company heading for downloads: the chosen company, else every company the user can see. */
export function companyHeading(f: MdFilters, lists: FilterLists | null, inData?: string[]) {
  const cos = lists?.companies ?? [];
  const pick = f.compc ? cos.filter((c) => c.compc === f.compc) : inData ? cos.filter((c) => inData.includes(c.compc)) : cos;
  return { name: pick.map((c) => c.name).join(" / "), logo: pick.length === 1 ? companyLogoUrl(pick[0].compc) : undefined };
}

/**
 * CSV + PDF buttons, shown only with the screen's export right (the API checks it again).
 * `build` fetches every matching row (export=1) and returns the table, or null when there is no data.
 */
export type MdTable = TableExport & { csvRows?: TableExport["rows"] };

export function MdExport({ screen, build }: { screen: string; build: () => Promise<MdTable | null> }) {
  const access = useAccess();
  const { user } = useAuth();
  const [busy, setBusy] = useState<"" | "csv" | "pdf">("");
  if (!access.can("MD", screen, "export")) return null;
  const run = async (kind: "csv" | "pdf") => {
    setBusy(kind);
    try {
      const t = await build();
      if (!t || !t.rows.length) return alert("No data for these filters, so there is nothing to download.");
      const by = user?.emp_name || user?.card_no || "";
      if (kind === "csv") downloadTableCsv({ ...t, rows: t.csvRows ?? t.rows, meta: [t.meta, by && `Downloaded by: ${by}`].filter(Boolean).join("  ·  ") });
      else printTablePdf({ ...t, landscape: true, by });
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="flex gap-2">
      <Button variant="secondary" size="sm" loading={busy === "csv"} onClick={() => run("csv")}>
        <Download className="h-4 w-4 mr-1" /> CSV
      </Button>
      <Button variant="secondary" size="sm" loading={busy === "pdf"} onClick={() => run("pdf")}>
        <FileText className="h-4 w-4 mr-1" /> PDF
      </Button>
    </div>
  );
}

/** No GPS / mock location / late sync markers. */
export function MdFlags({ noGps, mocked, late }: { noGps?: boolean; mocked?: boolean | null; late?: boolean }) {
  const tag = "inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded mr-1";
  return (
    <>
      {noGps && <span className={`${tag} bg-slate-200 text-slate-700`} title="No GPS position was sent">No GPS</span>}
      {mocked && <span className={`${tag} bg-red-100 text-red-700`} title="The phone reported a mock (fake) location">Mock location</span>}
      {late && <span className={`${tag} bg-amber-100 text-amber-800`} title="Received after its visit date">Late sync</span>}
    </>
  );
}

export const th = "px-3 py-2 text-left text-xs font-semibold text-slate-600 bg-slate-50 border-b border-line whitespace-nowrap";
export const td = "px-3 py-2 text-sm text-slate-800 border-b border-line/60";
