"use client";

import { MdGate, fmtTime } from "@/components/market/MdUi";
import { SimpleReport, type Col } from "@/components/market/SimpleReport";
import { mdApi, type ActivityRow } from "@/services/marketDataService";

const columns: Col<ActivityRow>[] = [
  { header: "Date", cell: (r) => r.date },
  { header: "Company", cell: (r, co) => co(r.compc) },
  { header: "Employee code", cell: (r) => r.empcode },
  { header: "Employee", cell: (r) => r.name ?? "-" },
  { header: "Submissions", align: "right", cell: (r) => r.submissions },
  { header: "Shops", align: "right", cell: (r) => r.shops },
  { header: "Retailers", align: "right", cell: (r) => r.retailers },
  { header: "Markets", align: "right", cell: (r) => r.markets },
  { header: "Late syncs", align: "right", cell: (r) => r.late_submissions, tone: (r) => (r.late_submissions ? "text-amber-700 font-semibold" : "") },
  { header: "First received", cell: (r) => fmtTime(r.first_received_at) },
  { header: "Last received", cell: (r) => fmtTime(r.last_received_at) },
];

export default function ActivityPage() {
  return (
    <MdGate screen="MD_ACTIVITY">
      <SimpleReport screen="MD_ACTIVITY" title="Employee Activity" subtitle="Visits and retailers covered per employee per day"
        fetch={mdApi.activity} columns={columns} show={["compc", "range", "empcode", "market_id"]} />
    </MdGate>
  );
}
