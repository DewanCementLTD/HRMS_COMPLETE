"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { Alert } from "@/components/ui/Alert";
import type { PdfColumn } from "@/lib/printTable";
import type { FilterLists, MdFilters } from "@/services/marketDataService";
import { MdFilterBar, MdExport, useFilterLists, filtersMeta, companyHeading, localToday, th, td } from "./MdUi";

export interface Col<R> {
  header: string;
  align?: PdfColumn["align"];
  /** Screen and PDF text (blank as "-"). */
  cell: (r: R, co: (compc: string) => string) => React.ReactNode;
  /** CSV value (blank as empty); defaults to the screen text. */
  csv?: (r: R, co: (compc: string) => string) => string | number;
  /** Extra screen-only class for the cell (e.g. red / green gap). Keep `cell` plain text so the PDF gets it. */
  tone?: (r: R) => string;
}

const monthAgo = () => {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toLocaleDateString("en-CA");
};

/**
 * One filter bar + one table + CSV/PDF (all matching rows, from the same API answer).
 * Opens on the last 30 days so a year of data never loads by default.
 */
export function SimpleReport<R>({
  screen, title, subtitle, fetch, columns, show = ["compc", "range", "empcode", "market_id", "retailer_id", "brand_id"],
  initial, above,
}: {
  screen: string; title: string; subtitle: string;
  fetch: (f: MdFilters, exportAll?: boolean) => Promise<{ rows: R[] }>;
  columns: Col<R>[];
  show?: Parameters<typeof MdFilterBar>[0]["show"];
  initial?: MdFilters;
  above?: (rows: R[], f: MdFilters, lists: FilterLists | null) => React.ReactNode;
}) {
  const { lists, error: listError } = useFilterLists();
  const [f, setF] = useState<MdFilters>({ date_from: monthAgo(), date_to: localToday(), ...initial });
  const [rows, setRows] = useState<R[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const change = (v: MdFilters) => { setLoading(true); setError(""); setF(v); };

  useEffect(() => {
    let stale = false; // a slower, older answer must not replace a newer one
    fetch(f).then((r) => !stale && setRows(r.rows)).catch((e) => !stale && setError(e.message))
      .finally(() => !stale && setLoading(false));
    return () => { stale = true; };
  }, [f, fetch]);

  const co = (c: string) => lists?.companies.find((x) => x.compc === c)?.name ?? c;

  const build = async () => {
    const all = (await fetch(f, true)).rows;
    const head = companyHeading(f, lists, [...new Set(all.map((r) => (r as { compc?: string }).compc ?? ""))]);
    const text = (v: React.ReactNode) => (typeof v === "string" || typeof v === "number" ? v : "");
    return {
      companyName: head.name, logoUrl: head.logo, title, meta: filtersMeta(f, lists),
      columns: columns.map((c) => ({ header: c.header, align: c.align })),
      rows: all.map((r) => columns.map((c) => text(c.cell(r, co)))),
      csvRows: all.map((r) => columns.map((c) => (c.csv ? c.csv(r, co) : text(c.cell(r, co))))),
    };
  };

  return (
    <div>
      <PageHeader title={title} subtitle={subtitle} actions={<MdExport screen={screen} build={build} />} />
      <MdFilterBar value={f} onChange={change} lists={lists} show={show} />
      {(error || listError) && <div className="mb-4"><Alert type="error" message={error || listError} /></div>}
      {loading || rows === null ? <div className="py-16 flex justify-center"><Spinner /></div> : (
        <>
          {above?.(rows, f, lists)}
          <Card className="overflow-x-auto">
            <table className="min-w-full">
              <thead><tr>{columns.map((c) => <th key={c.header} className={th} style={{ textAlign: c.align ?? "left" }}>{c.header}</th>)}</tr></thead>
              <tbody>
                {rows.length ? rows.map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    {columns.map((c) => <td key={c.header} className={`${td} tabular-nums ${/date|period|received/i.test(c.header) ? "whitespace-nowrap" : ""} ${c.tone?.(r) ?? ""}`} style={{ textAlign: c.align ?? "left" }}>{c.cell(r, co)}</td>)}
                  </tr>
                )) : <tr><td colSpan={columns.length} className="py-10 text-center text-slate-500">No data for these filters.</td></tr>}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
