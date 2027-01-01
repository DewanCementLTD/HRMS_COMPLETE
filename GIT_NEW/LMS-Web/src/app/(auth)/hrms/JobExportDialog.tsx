"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { Alert } from "@/components/ui/Alert";
import {
  startJobExport, getJobExport, jobExportFileUrl,
  type JobExport, type JobExportFilter, type RecruitmentScope,
} from "@/services/recruitmentService";
import type { RankedApplicant } from "@/models/recruitment";

// shortcut: average of two real jobs (about 0.5 MB per applicant), not the real file sizes.
const BYTES_EACH = 0.5 * 1024 * 1024;
const POLL_MS = 2000;
const MAX_POLL_FAILS = 5;

const sizeText = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

const FILTERS: { value: string; label: string; filter: JobExportFilter; match: (a: RankedApplicant) => boolean }[] = [
  { value: "all", label: "All applicants", filter: {}, match: () => true },
  ...["PENDING", "SHORTLISTED", "REJECTED"].map((s) => ({
    value: s, label: `Status: ${s.charAt(0)}${s.slice(1).toLowerCase()}`, filter: { status: s },
    match: (a: RankedApplicant) => a.status === s,
  })),
  ...["Hire", "Interview", "Consider", "Reject"].map((r) => ({
    value: r, label: `AI recommendation: ${r}`, filter: { recommendation: r },
    match: (a: RankedApplicant) => a.recommendation === r,
  })),
  { value: "NONE", label: "AI recommendation: Not evaluated", filter: { recommendation: "NONE" }, match: (a) => a.evaluation_id == null },
];

/** "Download all" for one job: pick a filter, start the export, follow it, download the ZIP. */
export function JobExportDialog({ adminCardNo, jobId, jobTitle, applicants, scope, onClose }: {
  adminCardNo: string; jobId: number; jobTitle: string; applicants: RankedApplicant[];
  scope?: RecruitmentScope; onClose: () => void;
}) {
  // The last export of this job is remembered, so closing the dialog or reloading the page does not lose it.
  const storeKey = `recruitment_export_${jobId}`;
  const [choice, setChoice] = useState("all");
  const [exp, setExp] = useState<JobExport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const id = window.localStorage.getItem(storeKey);
    if (!id) return;
    let alive = true;
    getJobExport(adminCardNo, id)
      .then((e) => { if (alive) setExp((cur) => cur ?? e); })
      .catch(() => window.localStorage.removeItem(storeKey)); // expired after 24 hours
    return () => { alive = false; };
  }, [adminCardNo, storeKey]);

  const runningId = exp?.status === "running" ? exp.export_id : null;
  useEffect(() => {
    if (!runningId) return;
    let fails = 0;
    const timer = setInterval(async () => {
      try {
        setExp(await getJobExport(adminCardNo, runningId));
        fails = 0;
      } catch (e) {
        if (++fails < MAX_POLL_FAILS) return;
        setError(e instanceof Error ? e.message : "The export status could not be read");
        setExp(null);
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [adminCardNo, runningId]);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const e = await startJobExport(adminCardNo, jobId, selected.filter, scope);
      window.localStorage.setItem(storeKey, e.export_id);
      setExp(e);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The export could not be started");
    } finally {
      setStarting(false);
    }
  }

  const selected = FILTERS.find((f) => f.value === choice) ?? FILTERS[0];
  const count = applicants.filter(selected.match).length;
  const percent = exp?.total ? Math.round((exp.done / exp.total) * 100) : 0;

  return (
    <Modal title="Download All" subtitle={jobTitle} size="sm" onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button onClick={start} loading={starting} disabled={starting || !!runningId || !count}>Start export</Button>
      </>}>
      <div className="space-y-4 text-sm text-gray-700">
        {error && <Alert type="error" message={error} />}
        <Select label="Applicants" options={FILTERS} value={choice} disabled={!!runningId}
          onChange={(e) => setChoice(e.target.value || "all")} />
        <p>
          <strong>{count}</strong> applicant{count === 1 ? "" : "s"}{count > 0 && <>, about {sizeText(count * BYTES_EACH)}</>}.
          The ZIP has a list for Excel and a folder per applicant with the form, AI evaluation, CV and photo.
        </p>

        {exp?.status === "running" && (
          <div role="status">
            <p className="mb-1.5">
              {exp.done < exp.total ? `Preparing ${exp.done} of ${exp.total} applicants…` : "Making the ZIP file…"}
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100">
              <div className="h-full bg-brand transition-all" style={{ width: `${percent}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-gray-500">You can close this window. The export keeps running.</p>
          </div>
        )}
        {exp?.status === "failed" && <Alert type="error" message="The export failed. Please start it again." />}
        {exp?.status === "ready" && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <p className="break-all normal-case font-medium text-emerald-900">{exp.file_name}</p>
            <p className="mb-2 text-xs text-emerald-800">{exp.total} applicants, {sizeText(exp.size ?? 0)}. Kept for 24 hours.</p>
            {exp.can_download ? (
              <a href={jobExportFileUrl(adminCardNo, exp.export_id)} download
                className="inline-flex items-center gap-1.5 font-medium text-indigo-700 hover:underline">
                <Download className="h-4 w-4" />Download
              </a>
            ) : <p className="text-xs text-emerald-800">Another user started this export, so only they can download it.</p>}
          </div>
        )}
        <p className="text-xs text-gray-500">This file holds personal data (CNIC, address, date of birth). Every export and download is recorded.</p>
      </div>
    </Modal>
  );
}
