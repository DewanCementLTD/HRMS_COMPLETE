"use client";

import { MdGate, fmt, csvNum } from "@/components/market/MdUi";
import { SimpleReport, type Col } from "@/components/market/SimpleReport";
import { mdApi, type Num, type PriceCmpRow } from "@/services/marketDataService";

// Gap = brand − our brand: positive means the competitor is dearer.
const gap = (n: Num) => (n == null ? "-" : `${n > 0 ? "+" : ""}${fmt(n)}`);
const gapTone = (n: Num) => (n == null || n === 0 ? "" : n > 0 ? "text-emerald-700" : "text-red-700");

const columns: Col<PriceCmpRow>[] = [
  { header: "Date", cell: (r) => r.date },
  { header: "Company", cell: (r, co) => co(r.compc) },
  { header: "Market", cell: (r) => r.market_name ?? "-" },
  { header: "Brand", cell: (r) => (r.is_own ? `${r.brand_name} (our brand)` : r.brand_name) },
  { header: "Avg wholesale", align: "right", cell: (r) => fmt(r.avg_wholesale), csv: (r) => csvNum(r.avg_wholesale) },
  { header: "Our wholesale", align: "right", cell: (r) => fmt(r.own_avg_wholesale), csv: (r) => csvNum(r.own_avg_wholesale) },
  { header: "Wholesale gap", align: "right", cell: (r) => (r.is_own ? "" : gap(r.gap_wholesale)), csv: (r) => (r.is_own ? "" : csvNum(r.gap_wholesale)), tone: (r) => gapTone(r.gap_wholesale) },
  { header: "Avg retail", align: "right", cell: (r) => fmt(r.avg_retail), csv: (r) => csvNum(r.avg_retail) },
  { header: "Our retail", align: "right", cell: (r) => fmt(r.own_avg_retail), csv: (r) => csvNum(r.own_avg_retail) },
  { header: "Retail gap", align: "right", cell: (r) => (r.is_own ? "" : gap(r.gap_retail)), csv: (r) => (r.is_own ? "" : csvNum(r.gap_retail)), tone: (r) => gapTone(r.gap_retail) },
  { header: "Samples (W/R)", align: "right", cell: (r) => `${r.wholesale_samples}/${r.retail_samples}` },
];

export default function PriceComparisonPage() {
  return (
    <MdGate screen="MD_PRICE_CMP">
      <SimpleReport screen="MD_PRICE_CMP" title="Price Comparison" subtitle="Our price against each competitor, by market and date (averages ignore blanks)"
        fetch={mdApi.priceComparison} columns={columns} show={["compc", "range", "market_id", "retailer_id", "brand_id"]} />
    </MdGate>
  );
}
