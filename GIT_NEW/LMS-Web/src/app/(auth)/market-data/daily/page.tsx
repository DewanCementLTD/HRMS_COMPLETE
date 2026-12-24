"use client";

import { useEffect, useState } from "react";
import { Camera, MapPin } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { Alert } from "@/components/ui/Alert";
import {
  MdGate, MdFilterBar, MdExport, MdFlags, useFilterLists, filtersMeta, companyHeading, fmt, csvNum, fmtTime, fileTime, localToday,
} from "@/components/market/MdUi";
import { mdApi, mapUrl, type DailyCompany, type DailyEmployee, type DailyReport, type MdFilters } from "@/services/marketDataService";

const DETAILS = [
  { key: "qty", label: "Qty Available" },
  { key: "wholesale_price", label: "Wholesale Price" },
  { key: "retail_price", label: "Retail Price" },
] as const;

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const marketsOf = (e: DailyEmployee) => [...new Set(e.shops.map((s) => s.market_name).filter(Boolean))].join(", ") || "-";

export default function DailyReportPage() {
  return <MdGate screen="MD_DAILY_RPT"><DailyReportScreen /></MdGate>;
}

function DailyReportScreen() {
  const { lists, error: listError } = useFilterLists();
  const [f, setF] = useState<MdFilters>({ date: localToday() });
  const [data, setData] = useState<DailyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const change = (v: MdFilters) => { setLoading(true); setError(""); setF(v); };

  useEffect(() => {
    let stale = false; // a slower, older answer must not replace a newer one
    mdApi.daily(f).then((d) => !stale && setData(d)).catch((e) => !stale && setError(e.message))
      .finally(() => !stale && setLoading(false));
    return () => { stale = true; };
  }, [f]);

  const build = async () => {
    const all = await mdApi.daily(f, true);
    if (!all.companies.length) return null;
    const head = companyHeading(f, lists, all.companies.map((c) => c.compc));
    return {
      companyName: head.name, logoUrl: head.logo, title: "Market Visit Report", meta: filtersMeta(f, lists),
      columns: ["Date", "Company", "Employee code", "Employee", "Market", "Retailer", "Location (typed)", "Current location (GPS)",
        "Received", "Brand", "Other brand name", "Quantity", "Wholesale price", "Retail price", "Flags"],
      rows: csvRows(all),
      bodyHtml: printHtml(all),
    };
  };

  return (
    <div>
      <PageHeader
        title="Daily Market Visit Report"
        subtitle="Every submission of the day, retailers listed together per employee"
        actions={<MdExport screen="MD_DAILY_RPT" build={build} />}
      />
      <MdFilterBar value={f} onChange={change} lists={lists} show={["compc", "date", "empcode", "market_id", "retailer_id", "brand_id"]} />
      {(error || listError) && <div className="mb-4"><Alert type="error" message={error || listError} /></div>}
      {loading ? (
        <div className="py-16 flex justify-center"><Spinner /></div>
      ) : !data?.companies.length ? (
        <Card className="p-10 text-center text-slate-500">No market visits for {f.date}.</Card>
      ) : (
        <div className="space-y-6">
          {data.companies.map((co) => co.employees.map((e) => (
            <EmployeeSheet key={`${co.compc}-${e.empcode}`} co={co} e={e} date={data.date} />
          )))}
        </div>
      )}
    </div>
  );
}

function EmployeeSheet({ co, e, date }: { co: DailyCompany; e: DailyEmployee; date: string }) {
  const cell = "border border-slate-300 px-2 py-1 text-sm";
  const head = "border border-slate-300 px-2 py-1 text-xs font-semibold bg-slate-100 text-slate-700";
  const notes = e.shops.filter((s) => s.note);
  return (
    <Card className="p-5 overflow-x-auto">
      <div className="text-center mb-3">
        <p className="text-lg font-bold text-ink">{co.name}{e.branch_name ? ` - ${e.branch_name}` : ""}</p>
        <p className="text-sm font-semibold text-slate-600">Market Visit Report</p>
      </div>
      <div className="flex flex-wrap justify-between gap-3 text-sm mb-3">
        <span><b>Visiting Person:</b> {e.name ?? e.empcode} ({e.empcode})</span>
        <span><b>Visiting Market:</b> {marketsOf(e)}</span>
        <span><b>Date:</b> {date}</span>
        <span className="text-slate-500">{e.submissions} submission(s){co.unit ? ` · Qty in ${co.unit}` : ""}</span>
      </div>
      <table className="min-w-full border-collapse">
        <thead>
          <tr>
            <th className={head} rowSpan={2}>S/#</th>
            <th className={head} rowSpan={2}>Retailer&apos;s Info</th>
            <th className={head} rowSpan={2}>Location (typed)</th>
            <th className={head} rowSpan={2}>Current location (GPS)</th>
            <th className={head} rowSpan={2}>Details</th>
            <th className={head} colSpan={co.brands.length}>Brands</th>
            <th className={head} rowSpan={2}>Total</th>
          </tr>
          <tr>{co.brands.map((b) => <th key={b.brand_id} className={head}>{b.name}</th>)}</tr>
        </thead>
        <tbody>
          {e.shops.map((s, i) => DETAILS.map((d, di) => (
            <tr key={`${s.shop_id}-${d.key}`} className={i % 2 ? "bg-slate-50/60" : ""}>
              {di === 0 && (
                <>
                  <td className={`${cell} text-center align-top`} rowSpan={3}>{i + 1}</td>
                  <td className={`${cell} align-top font-medium`} rowSpan={3}>
                    {s.retailer_name ?? "-"}
                    <div className="text-[11px] text-slate-500 font-normal">{fmtTime(s.received_at)}</div>
                    <MdFlags noGps={s.lat == null} mocked={s.gps_mocked} late={s.late} />
                  </td>
                  <td className={`${cell} align-top`} rowSpan={3}>{s.typed_location ?? "-"}</td>
                  <td className={`${cell} align-top`} rowSpan={3}>
                    {s.place_name ?? "-"}
                    <div className="flex gap-2 mt-1">
                      {mapUrl(s.lat, s.lng) && (
                        <a href={mapUrl(s.lat, s.lng)!} target="_blank" rel="noreferrer" className="text-xs text-brand inline-flex items-center gap-0.5">
                          <MapPin className="h-3 w-3" /> Map
                        </a>
                      )}
                      {s.has_photo && (
                        <a href={mdApi.photoUrl(s.visit_id, s.shop_id)} target="_blank" rel="noreferrer" className="text-xs text-brand inline-flex items-center gap-0.5">
                          <Camera className="h-3 w-3" /> Photo
                        </a>
                      )}
                    </div>
                  </td>
                </>
              )}
              <td className={`${cell} whitespace-nowrap text-slate-600`}>{d.label}</td>
              {co.brands.map((b) => {
                const fig = s.figures[b.brand_id];
                return (
                  <td key={b.brand_id} className={`${cell} text-right tabular-nums`}>
                    {fmt(fig?.[d.key] ?? null)}
                    {di === 0 && fig?.other_brand_name && <div className="text-[10px] text-slate-500 text-left">{fig.other_brand_name}</div>}
                  </td>
                );
              })}
              <td className={`${cell} text-right font-semibold tabular-nums`}>{di === 0 ? fmt(s.total_qty) : ""}</td>
            </tr>
          )))}
        </tbody>
      </table>
      <div className="mt-4 text-sm space-y-2">
        <p className="font-semibold">Market Feedback:</p>
        {e.feedback.length ? e.feedback.map((fb) => (
          <div key={fb.visit_id} className="border-b border-dashed border-slate-300 pb-1">
            {fb.market_name && <span className="text-slate-500">[{fb.market_name}] </span>}
            {fb.text ?? ""}
            {fb.reasons.length > 0 && <div className="text-xs text-slate-600 mt-0.5"><b>Reasons:</b> {fb.reasons.join(", ")}</div>}
          </div>
        )) : <p className="text-slate-400">-</p>}
        {notes.length > 0 && (
          <>
            <p className="font-semibold pt-2">Notes:</p>
            {notes.map((s) => <p key={s.shop_id}><b>{s.retailer_name ?? s.typed_location ?? "Shop"}:</b> {s.note}</p>)}
          </>
        )}
      </div>
    </Card>
  );
}

/** One CSV row per retailer and brand that has a figure. Blank stays blank. */
function csvRows(r: DailyReport) {
  const out: (string | number)[][] = [];
  for (const co of r.companies) for (const e of co.employees) for (const s of e.shops) for (const b of co.brands) {
    const fig = s.figures[b.brand_id];
    if (!fig) continue;
    out.push([
      r.date, co.name, e.empcode, e.name ?? "", s.market_name ?? "", s.retailer_name ?? "", s.typed_location ?? "", s.place_name ?? "",
      fileTime(s.received_at), b.name, fig.other_brand_name ?? "", csvNum(fig.qty), csvNum(fig.wholesale_price), csvNum(fig.retail_price),
      [s.lat == null && "No GPS", s.gps_mocked && "Mock location", s.late && "Late sync"].filter(Boolean).join("; "),
    ]);
  }
  return out;
}

/** The paper form, one page block per employee, for the PDF. */
function printHtml(r: DailyReport) {
  const c = "border:1px solid #888;padding:2px 4px";
  const h = `${c};background:#eef1f6;font-weight:bold`;
  return r.companies.map((co) => co.employees.map((e, ei) => `
    <div style="${ei || r.companies.indexOf(co) ? "page-break-before:always;" : ""}">
      <div style="text-align:center;margin:4px 0 6px"><div style="font-size:14px;font-weight:bold">${esc(co.name)}${e.branch_name ? ` - ${esc(e.branch_name)}` : ""}</div>
        <div style="font-weight:bold">Market Visit Report</div></div>
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;font-size:10px">
        <span><b>Visiting Person:</b> ${esc(e.name ?? e.empcode)} (${esc(e.empcode)})</span>
        <span><b>Visiting Market:</b> ${esc(marketsOf(e))}</span><span><b>Date:</b> ${esc(r.date)}</span></div>
      <table style="width:100%;border-collapse:collapse;font-size:9px">
        <thead><tr><th style="${h}" rowspan="2">S/#</th><th style="${h}" rowspan="2">Retailer's Info</th><th style="${h}" rowspan="2">Location</th>
          <th style="${h}" rowspan="2">Current location (GPS)</th><th style="${h}" rowspan="2">Details</th>
          <th style="${h}" colspan="${co.brands.length}">Brands</th><th style="${h}" rowspan="2">Total</th></tr>
          <tr>${co.brands.map((b) => `<th style="${h}">${esc(b.name)}</th>`).join("")}</tr></thead>
        <tbody>${e.shops.map((s, i) => DETAILS.map((d, di) => `<tr style="page-break-inside:avoid">
          ${di === 0 ? `<td style="${c};text-align:center" rowspan="3">${i + 1}</td>
            <td style="${c}" rowspan="3">${esc(s.retailer_name ?? "-")}<br><span style="color:#666">${esc(fmtTime(s.received_at))}</span>
              ${[s.lat == null && "No GPS", s.gps_mocked && "Mock location", s.late && "Late sync"].filter(Boolean).map((x) => `<br><b>${x}</b>`).join("")}</td>
            <td style="${c}" rowspan="3">${esc(s.typed_location ?? "-")}</td><td style="${c}" rowspan="3">${esc(s.place_name ?? "-")}</td>` : ""}
          <td style="${c};white-space:nowrap">${d.label}</td>
          ${co.brands.map((b) => {
            const fig = s.figures[b.brand_id];
            return `<td style="${c};text-align:right">${esc(fmt(fig?.[d.key] ?? null))}${di === 0 && fig?.other_brand_name ? `<br><span style="color:#666">${esc(fig.other_brand_name)}</span>` : ""}</td>`;
          }).join("")}
          <td style="${c};text-align:right;font-weight:bold">${di === 0 ? esc(fmt(s.total_qty)) : ""}</td></tr>`).join("")).join("")}</tbody>
      </table>
      <div style="margin-top:8px;font-size:10px"><b>Market Feedback:</b>
        ${e.feedback.map((fb) => `<div style="border-bottom:1px dashed #999;padding:2px 0">${fb.market_name ? `[${esc(fb.market_name)}] ` : ""}${esc(fb.text ?? "")}
          ${fb.reasons.length ? `<br><i>Reasons: ${esc(fb.reasons.join(", "))}</i>` : ""}</div>`).join("") || "<div>-</div>"}
        ${e.shops.some((s) => s.note) ? `<div style="margin-top:6px"><b>Notes:</b>${e.shops.filter((s) => s.note).map((s) => `<div>${esc(s.retailer_name ?? s.typed_location ?? "Shop")}: ${esc(s.note)}</div>`).join("")}</div>` : ""}
      </div>
    </div>`).join("")).join("");
}
