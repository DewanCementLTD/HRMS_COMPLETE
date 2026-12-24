"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import {
  MdGate, MdFilterBar, MdExport, MdFlags, useFilterLists, filtersMeta, companyHeading, fmt, fmtTime, th, td,
} from "@/components/market/MdUi";
import { mdApi, mapUrl, type MdFilters, type VisitDetail, type VisitRow } from "@/services/marketDataService";

const PAGE = 50;

export default function VisitsPage() {
  return <MdGate screen="MD_VISITS"><VisitsScreen /></MdGate>;
}

function VisitsScreen() {
  const { lists, error: listError } = useFilterLists();
  const [f, setF] = useState<MdFilters>({});
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; visits: VisitRow[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const go = (v: MdFilters, p: number) => { setLoading(true); setError(""); setF(v); setPage(p); };

  useEffect(() => {
    let stale = false;
    mdApi.visits(f, page, PAGE).then((d) => !stale && setData(d)).catch((e) => !stale && setError(e.message))
      .finally(() => !stale && setLoading(false));
    return () => { stale = true; };
  }, [f, page]);

  const build = async () => {
    const all = await mdApi.visits(f, 1, PAGE, true);
    const head = companyHeading(f, lists, [...new Set(all.visits.map((v) => v.company.compc))]);
    return {
      companyName: head.name, logoUrl: head.logo, title: "Market Visits", meta: filtersMeta(f, lists),
      columns: ["Visit #", "Visit date", "Received", "Company", "Employee code", "Employee", "Branch", "Market", "GPS location", "Shops", "Feedback", "Flags"],
      rows: all.visits.map((v) => [
        v.visit_id, v.visit_date, fmtTime(v.received_at), v.company.name, v.employee.empcode, v.employee.name ?? "", v.branch_name ?? "",
        v.market_name ?? "", v.place_name ?? "", v.shops_count, v.feedback_text ?? "",
        [!v.has_gps && "No GPS", v.gps_mocked && "Mock location", v.late && "Late sync"].filter(Boolean).join("; "),
      ]),
    };
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  return (
    <div>
      <PageHeader title="Market Visits" subtitle="All submissions from the mobile app (read-only)" actions={<MdExport screen="MD_VISITS" build={build} />} />
      <MdFilterBar value={f} onChange={(v) => go(v, 1)} lists={lists}
        show={["compc", "range", "empcode", "market_id", "retailer_id", "brand_id"]} />
      {(error || listError) && <div className="mb-4"><Alert type="error" message={error || listError} /></div>}
      <Card className="overflow-x-auto">
        {loading ? <div className="py-16 flex justify-center"><Spinner /></div> : (
          <table className="min-w-full">
            <thead><tr>
              {["Visit date", "Received", "Employee", "Company", "Market", "GPS location", "Shops", "Feedback", ""].map((h) => <th key={h} className={th}>{h}</th>)}
            </tr></thead>
            <tbody>
              {data?.visits.length ? data.visits.map((v) => (
                <tr key={v.visit_id} className="hover:bg-slate-50 cursor-pointer" onClick={() => setOpen(v.visit_id)}>
                  <td className={td}>{v.visit_date}</td>
                  <td className={td}>{fmtTime(v.received_at)}<div><MdFlags noGps={!v.has_gps} mocked={v.gps_mocked} late={v.late} /></div></td>
                  <td className={td}>{v.employee.name ?? "-"}<div className="text-xs text-slate-500">{v.employee.empcode}</div></td>
                  <td className={td}>{v.company.name}{v.branch_name && <div className="text-xs text-slate-500">{v.branch_name}</div>}</td>
                  <td className={td}>{v.market_name ?? "-"}</td>
                  <td className={td}>{v.place_name ?? "-"}</td>
                  <td className={`${td} text-right`}>{v.shops_count}</td>
                  <td className={`${td} max-w-xs truncate`} title={v.feedback_text ?? ""}>{v.feedback_text ?? "-"}</td>
                  <td className={td}><span className="text-brand text-xs">Open</span></td>
                </tr>
              )) : <tr><td colSpan={9} className="py-10 text-center text-slate-500">No visits for these filters.</td></tr>}
            </tbody>
          </table>
        )}
      </Card>
      {data && data.total > PAGE && (
        <div className="flex items-center justify-end gap-3 mt-3 text-sm">
          <span className="text-slate-500">{data.total} visits · page {page} of {pages}</span>
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => go(f, page - 1)}>Previous</Button>
          <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => go(f, page + 1)}>Next</Button>
        </div>
      )}
      {open !== null && <VisitModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function VisitModal({ id, onClose }: { id: number; onClose: () => void }) {
  const [v, setV] = useState<VisitDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { mdApi.visit(id).then(setV).catch((e) => setError(e.message)); }, [id]);
  const cell = "border border-slate-200 px-2 py-1 text-sm";
  return (
    <Modal title={`Visit #${id}`} subtitle={v ? `${v.employee.name ?? v.employee.empcode} · ${v.visit_date} · ${v.company.name}` : undefined} size="xl" onClose={onClose}>
      {error ? <Alert type="error" message={error} /> : !v ? <div className="py-10 flex justify-center"><Spinner /></div> : (
        <div className="space-y-4 text-sm">
          <div className="grid sm:grid-cols-3 gap-2">
            <p><b>Market:</b> {v.market ? `${v.market.name}${v.market.city ? `, ${v.market.city}` : ""}` : "-"}</p>
            <p><b>Received:</b> {fmtTime(v.received_at)}</p>
            <p><b>Product:</b> {v.product.name} ({v.product.unit})</p>
            <p><b>GPS location:</b> {v.place_name ?? "-"} {v.gps && mapUrl(v.gps.latitude, v.gps.longitude) && (
              <a className="text-brand text-xs" target="_blank" rel="noreferrer" href={mapUrl(v.gps.latitude, v.gps.longitude)!}>Map</a>)}</p>
            <p><MdFlags noGps={!v.gps} mocked={v.gps?.mocked} late={new Date(v.received_at).toLocaleDateString("en-CA") > v.visit_date} /></p>
            <p><b>App:</b> {v.app_version ?? "-"}</p>
          </div>
          {v.shops.map((s, i) => (
            <div key={s.shop_id} className="border border-line rounded-xl p-3">
              <div className="flex flex-wrap justify-between gap-2 mb-2">
                <p className="font-semibold">{i + 1}. {s.retailer?.name ?? "(no retailer picked)"}</p>
                <div className="flex gap-3 text-xs">
                  {s.gps && mapUrl(s.gps.latitude, s.gps.longitude) && <a className="text-brand" target="_blank" rel="noreferrer" href={mapUrl(s.gps.latitude, s.gps.longitude)!}>Map</a>}
                  {s.has_photo && <a className="text-brand" target="_blank" rel="noreferrer" href={mdApi.photoUrl(v.visit_id, s.shop_id)}>Photo</a>}
                </div>
              </div>
              <p className="text-xs text-slate-600 mb-2">
                <b>Location (typed):</b> {s.typed_location ?? "-"} · <b>GPS:</b> {s.place_name ?? "-"} <MdFlags noGps={!s.gps} mocked={s.gps?.mocked} />
              </p>
              {s.brands.length > 0 && (
                <table className="border-collapse">
                  <thead><tr>{["Brand", "Qty", "Wholesale", "Retail"].map((h) => <th key={h} className={`${cell} bg-slate-50 text-xs`}>{h}</th>)}</tr></thead>
                  <tbody>{s.brands.map((b) => (
                    <tr key={b.brand_id}>
                      <td className={cell}>{b.name}{b.other_brand_name ? ` (${b.other_brand_name})` : ""}</td>
                      <td className={`${cell} text-right`}>{fmt(b.qty)}</td>
                      <td className={`${cell} text-right`}>{fmt(b.wholesale_price)}</td>
                      <td className={`${cell} text-right`}>{fmt(b.retail_price)}</td>
                    </tr>
                  ))}
                    <tr><td className={`${cell} font-semibold`}>Total</td><td className={`${cell} text-right font-semibold`}>{fmt(s.total_qty)}</td><td className={cell} /><td className={cell} /></tr>
                  </tbody>
                </table>
              )}
              {s.note && <p className="mt-2"><b>Note:</b> {s.note}</p>}
            </div>
          ))}
          <div>
            <p className="font-semibold">Market Feedback</p>
            <p>{v.feedback_text ?? "-"}</p>
            {v.feedback_reasons.length > 0 && <p className="text-xs text-slate-600"><b>Reasons:</b> {v.feedback_reasons.map((r) => r.name).join(", ")}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}
