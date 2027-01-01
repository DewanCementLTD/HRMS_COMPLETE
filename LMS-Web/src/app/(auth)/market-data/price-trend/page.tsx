"use client";

import { useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/Card";
import { MdGate, fmt, csvNum } from "@/components/market/MdUi";
import { SimpleReport, type Col } from "@/components/market/SimpleReport";
import { mdApi, type TrendRow } from "@/services/marketDataService";

// Validated categorical order (dataviz default palette); a brand keeps its slot while picked.
const SLOTS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];

const columns: Col<TrendRow>[] = [
  { header: "Period start", cell: (r) => r.period_start },
  { header: "Company", cell: (r, co) => co(r.compc) },
  { header: "Brand", cell: (r) => (r.is_own ? `${r.brand_name} (our brand)` : r.brand_name) },
  { header: "Avg wholesale", align: "right", cell: (r) => fmt(r.avg_wholesale), csv: (r) => csvNum(r.avg_wholesale) },
  { header: "Min wholesale", align: "right", cell: (r) => fmt(r.min_wholesale), csv: (r) => csvNum(r.min_wholesale) },
  { header: "Max wholesale", align: "right", cell: (r) => fmt(r.max_wholesale), csv: (r) => csvNum(r.max_wholesale) },
  { header: "Avg retail", align: "right", cell: (r) => fmt(r.avg_retail), csv: (r) => csvNum(r.avg_retail) },
  { header: "Min retail", align: "right", cell: (r) => fmt(r.min_retail), csv: (r) => csvNum(r.min_retail) },
  { header: "Max retail", align: "right", cell: (r) => fmt(r.max_retail), csv: (r) => csvNum(r.max_retail) },
  { header: "Samples (W/R)", align: "right", cell: (r) => `${r.wholesale_samples}/${r.retail_samples}` },
];

export default function PriceTrendPage() {
  return (
    <MdGate screen="MD_PRICE_TREND">
      <SimpleReport screen="MD_PRICE_TREND" title="Price Trend" subtitle="Average price of selected brands over time (blanks are not averaged)"
        fetch={mdApi.priceTrend} columns={columns} initial={{ period: "week" }}
        show={["compc", "range", "period", "market_id", "retailer_id"]}
        above={(rows) => <TrendChart rows={rows} />} />
    </MdGate>
  );
}

function TrendChart({ rows }: { rows: TrendRow[] }) {
  const [metric, setMetric] = useState<"avg_wholesale" | "avg_retail">("avg_wholesale");
  // brand_id -> slot index; picking takes the lowest free slot, so picked brands never change colour.
  const [picked, setPicked] = useState<Map<number, number> | null>(null);

  const brands = [...new Map(rows.map((r) => [r.brand_id, r])).values()];
  const multiCo = new Set(rows.map((r) => r.compc)).size > 1;
  const label = (r: TrendRow) => `${r.brand_name}${multiCo ? ` (${r.compc})` : ""}`;
  const chosen = picked ?? new Map(
    [...brands.filter((b) => b.is_own), ...brands.filter((b) => !b.is_own)].slice(0, 4).map((b, i) => [b.brand_id, i]),
  );
  const toggle = (id: number) => {
    const next = new Map(chosen);
    if (next.has(id)) next.delete(id);
    else {
      const used = new Set(next.values());
      const free = SLOTS.findIndex((_, i) => !used.has(i));
      if (free < 0) return; // 8 lines at most; more are unreadable
      next.set(id, free);
    }
    setPicked(next);
  };

  const periods = [...new Set(rows.map((r) => r.period_start))].sort();
  const data = periods.map((p) => {
    const point: Record<string, string | number | null> = { period: p };
    for (const r of rows) if (r.period_start === p && chosen.has(r.brand_id)) point[`b${r.brand_id}`] = r[metric];
    return point;
  });
  if (!rows.length) return null;

  return (
    <Card className="p-4 mb-4">
      <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
        <select className="px-3 py-1.5 rounded-lg border border-gray-300" value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>
          <option value="avg_wholesale">Wholesale price</option>
          <option value="avg_retail">Retail price</option>
        </select>
        <span className="text-slate-500 ml-2">Brands (up to 8):</span>
        {brands.map((b) => (
          <label key={b.brand_id} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-line cursor-pointer">
            <input type="checkbox" checked={chosen.has(b.brand_id)} onChange={() => toggle(b.brand_id)} />
            {chosen.has(b.brand_id) && <span className="h-2 w-2 rounded-full" style={{ background: SLOTS[chosen.get(b.brand_id)!] }} />}
            {label(b)}
          </label>
        ))}
      </div>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid, #e5e7eb)" vertical={false} />
            <XAxis dataKey="period" tick={{ fontSize: 11, fill: "var(--chart-axis, #64748b)" }} />
            <YAxis tick={{ fontSize: 11, fill: "var(--chart-axis, #64748b)" }} domain={["auto", "auto"]} />
            <Tooltip formatter={(v) => fmt(v as number)} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {brands.filter((b) => chosen.has(b.brand_id)).map((b) => (
              <Line key={b.brand_id} dataKey={`b${b.brand_id}`} name={label(b)} stroke={SLOTS[chosen.get(b.brand_id)!]}
                strokeWidth={2} dot={{ r: 4 }} connectNulls={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
