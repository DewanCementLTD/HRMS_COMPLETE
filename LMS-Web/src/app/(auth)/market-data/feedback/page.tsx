"use client";

import Link from "next/link";
import { MdGate } from "@/components/market/MdUi";
import { SimpleReport, type Col } from "@/components/market/SimpleReport";
import { useAccess } from "@/components/layout/access-context";
import { mdApi, type FeedbackRow } from "@/services/marketDataService";

const columns: Col<FeedbackRow>[] = [
  { header: "Company", cell: (r, co) => co(r.compc) },
  { header: "Market", cell: (r) => r.market_name ?? "(no market)" },
  { header: "Reason", cell: (r) => r.reason_name ?? "(no reason picked)" },
  { header: "Visits with reason", align: "right", cell: (r) => r.visits },
  { header: "Market visits", align: "right", cell: (r) => r.market_total_visits },
  { header: "Visits with comments", align: "right", cell: (r) => r.market_visits_with_text },
];

export default function FeedbackPage() {
  const access = useAccess();
  return (
    <MdGate screen="MD_FEEDBACK">
      <SimpleReport screen="MD_FEEDBACK" title="Feedback Summary" subtitle="Feedback reasons counted by market for the period"
        fetch={mdApi.feedback} columns={columns} show={["compc", "range", "empcode", "market_id"]}
        above={() => access.can("MD", "MD_VISITS", "view") && (
          <p className="text-sm text-slate-500 mb-3">The original comments are on each visit: <Link className="text-brand" href="/market-data/visits">open Market Visits</Link>.</p>
        )} />
    </MdGate>
  );
}
