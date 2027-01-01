"use client";

import { initCap } from "@/lib/textCase";
import { useEffect, useState } from "react";
import { Copy, Printer } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Alert";
import { Spinner } from "@/components/ui/Spinner";
import {
  getPortalConfig, savePortalConfig, getApplicationForm, applicationPhotoUrl, applyLink, type PortalConfig,
} from "@/services/recruitmentService";

// ─────────────────────────────────────────────────────────────────
// Careers portal settings — one per company (the company selected in the top bar)
// ─────────────────────────────────────────────────────────────────

export function CareersPortalSettings({ adminCardNo, compc, onClose, onSaved }: {
  adminCardNo: string; compc: string; onClose: () => void; onSaved: (cfg: PortalConfig) => void;
}) {
  const [cfg, setCfg] = useState<PortalConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getPortalConfig(adminCardNo, compc)
      .then((c) => setCfg({ ...c, slug: c.slug || slugify(c.display_name || "") }))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [adminCardNo, compc]);

  async function save() {
    if (!cfg) return;
    setSaving(true);
    setError(null);
    try {
      const { compc: _c, ...body } = cfg;
      void _c;
      const res = await savePortalConfig(adminCardNo, compc, body);
      setCfg(res.config);
      onSaved(res.config);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const link = cfg?.slug ? applyLink(cfg) : "";

  return (
    <Modal title="Careers Portal" subtitle="Public job applications for this company" onClose={onClose} size="lg"
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button onClick={save} loading={saving} disabled={!cfg}>Save</Button></>}>
      {error && <div className="mb-4"><Alert type="error" message={error} onClose={() => setError(null)} /></div>}
      {!cfg ? (!error && <div className="flex justify-center py-8"><Spinner /></div>) : (
        <div className="space-y-4">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-800">
            <input type="checkbox" checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} />
            External recruitment portal enabled
          </label>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Portal identifier (used in links) *" value={cfg.slug}
              onChange={(e) => setCfg({ ...cfg, slug: e.target.value.toLowerCase() })} placeholder="e.g. dewan-cement" />
            <Input label="Name shown to candidates" value={cfg.display_name || ""}
              onChange={(e) => setCfg({ ...cfg, display_name: e.target.value })} />
            <Input label="Company careers website" value={cfg.careers_url || ""}
              onChange={(e) => setCfg({ ...cfg, careers_url: e.target.value })} placeholder="https://example.com/careers" />
            <Input label="HRMS application portal URL" value={cfg.portal_url || ""}
              onChange={(e) => setCfg({ ...cfg, portal_url: e.target.value })} placeholder="https://hrms.d-tech.com.pk" />
            <div className="sm:col-span-2">
              <Input label="Application source label" value={cfg.source_label || ""}
                onChange={(e) => setCfg({ ...cfg, source_label: e.target.value })}
                placeholder={`${cfg.display_name || "Company"} Careers Website`} />
            </div>
          </div>
          {link && (
            <div className="rounded-xl bg-gray-50 p-3 text-sm">
              <p className="text-gray-500">Apply link (all open jobs). For one job add <code>&amp;job=&lt;Job ID&gt;</code>.</p>
              <div className="mt-1 flex items-center gap-2">
                <code className="break-all text-gray-800">{link}</code>
                <button title="Copy" className="text-indigo-600 hover:text-indigo-800"
                  onClick={() => { navigator.clipboard?.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                  <Copy className="h-4 w-4" />
                </button>
                {copied && <span className="text-xs text-green-600">Copied</span>}
              </div>
            </div>
          )}
          <p className="text-xs text-gray-500">
            Only jobs that are <strong>Open</strong> and marked <strong>On careers portal</strong> in the jobs list are shown publicly.
            Applications arrive in the normal applications list with the source label above.
          </p>
        </div>
      )}
    </Modal>
  );
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

// ─────────────────────────────────────────────────────────────────
// Pre-employment form submitted through the portal (read-only + print)
// ─────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const rows = (v: unknown) => (Array.isArray(v) ? (v as Obj[]) : []);

const DECL_LABELS: Record<string, string> = {
  service_bond: "Under service bond with current employer",
  army_reservist: "Reservist in the Army",
  illness: "Disease / chronic illness / disability affecting work",
  convicted: "Convicted for any criminal offence",
  terminated: "Terminated in any previous employment",
  disciplinary: "Disciplinary action in previous employment",
  applied_before: "Previously applied / interviewed here",
  employed_before: "Previously employed here / group company",
  relative_working: "Relative working in the company / group",
};

/** The form as plain sections, shared by the dialog and the print view. */
function formSections(f: Obj) {
  const kin = (f.next_of_kin || {}) as Obj;
  const decl = (f.declarations || {}) as Record<string, Obj>;
  return {
    fields: [
      ["Applied for", f.job_title], ["Name", f.name], ["Father's / Husband's name", f.father_name],
      ["Marital status", f.marital_status], ["CNIC", f.cnic], ["Date of birth", f.dob], ["EOBI No.", f.eobi_no],
      ["Gender", f.gender], ["Nationality", f.nationality], ["Religion", f.religion], ["Blood group", f.blood_group],
      ["Mobile", f.mobile], ["Landline", f.landline], ["Email", f.email], ["City", f.city],
      ["Current address", f.current_address], ["Permanent address", f.permanent_address],
      ["LinkedIn", f.linkedin], ["Portfolio", f.portfolio],
      ["Current designation", f.current_designation], ["Current company", f.current_company],
      ["Total experience (yrs)", f.total_experience_years], ["Relevant / non-relevant (yrs)",
        [f.relevant_experience_years, f.non_relevant_experience_years].filter(Boolean).join(" / ")],
      ["Skills", Array.isArray(f.skills) ? (f.skills as string[]).join(", ") : ""],
      ["Languages", f.languages], ["Certifications", f.certifications], ["Summary", f.summary],
    ].map(([k, v]) => [str(k), str(v)]).filter(([, v]) => v),
    tables: [
      { title: "Education", head: ["Qualification", "Degree / Certificate", "Institution", "Year", "GPA / %"],
        body: rows(f.education).map((r) => [r.level, r.degree, r.institution, r.year, r.grade].map(str)) },
      { title: "Trainings completed", head: ["Title", "Institute", "Duration", "Year"],
        body: rows(f.trainings).map((r) => [r.title, r.institute, r.duration, r.year].map(str)) },
      { title: "Experience", head: ["Organization", "Designation", "Start", "End", "Reason for leaving"],
        body: rows(f.experience).map((r) => [r.organization, r.designation, r.start_date, r.end_date, r.reason_for_leaving].map(str)) },
      { title: "Next of kin", head: ["Name", "Relation", "Landline", "Mobile"],
        body: [[kin.name, kin.relation, kin.landline, kin.mobile].map(str)].filter((r) => r.some(Boolean)) },
      { title: "In case of emergency", head: ["Name", "Relation", "Landline", "Mobile"],
        body: rows(f.emergency_contacts).map((r) => [r.name, r.relation, r.landline, r.mobile].map(str)) },
      { title: "Professional references", head: ["Name", "Designation & Dept.", "Organization & Address", "Mobile"],
        body: rows(f.references).map((r) => [r.name, r.designation_department, r.organization_address, r.mobile].map(str)) },
      { title: "Declarations", head: ["Question", "Answer", "Details"],
        body: Object.entries(DECL_LABELS).map(([k, label]) => [
          label, decl[k]?.answer === "Y" ? "Yes" : decl[k]?.answer === "N" ? "No" : "—", str(decl[k]?.details)]) },
    ].filter((t) => t.body.length),
  };
}

const esc = (s: string) => initCap(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function printForm(f: Obj, photoUrl: string | null, submittedAt: string | null) {
  const { fields, tables } = formSections(f);
  const html = `<!doctype html><html><head><title>Pre-Employment Application Form - ${esc(str(f.name))}</title>
<style>.decl{text-transform:capitalize}body{font:12px Arial,sans-serif;margin:24px;color:#111}h1{font-size:18px;text-align:center;margin:0 0 4px}
.sub{text-align:center;color:#555;margin-bottom:12px}h2{font-size:13px;background:#eee;padding:4px 6px;margin:14px 0 6px}
table{width:100%;border-collapse:collapse}td,th{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}
.kv td:first-child{width:32%;background:#fafafa;font-weight:bold}.photo{float:right;width:110px;height:130px;object-fit:cover;border:1px solid #999}
.decl{margin-top:16px;font-size:11px}</style></head><body>
${photoUrl ? `<img class="photo" src="${esc(photoUrl)}" alt="">` : ""}
<h1>Pre - Employment Application Form</h1>
<div class="sub">${esc(str(f.company))} · Submitted Online ${esc(submittedAt || "")}</div>
<table class="kv">${fields.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
${tables.map((t) => `<h2>${esc(t.title)}</h2><table><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>
${t.body.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`).join("")}
<p class="decl">${f.declaration_accepted ? "☑" : "☐"} I confirm that the information provided above and documents provided to secure employment are correct and genuine to the best of my knowledge and belief. I further understand that if any of these is found to false, forged or fake, it will render my employment liable for termination.</p>
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`;
  const win = window.open("", "_blank", "width=1000,height=900");
  if (!win) return;
  win.document.write(html);
  win.document.close();
}

export function PortalFormModal({ adminCardNo, appId, title, onClose }: {
  adminCardNo: string; appId: number; title: string; onClose: () => void;
}) {
  const [data, setData] = useState<{ form: Obj; has_photo: boolean; submitted_at: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getApplicationForm(adminCardNo, appId).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [adminCardNo, appId]);

  const photo = data?.has_photo ? applicationPhotoUrl(adminCardNo, appId) : null;
  const s = data ? formSections(data.form) : null;

  return (
    <Modal title="Pre-Employment Application Form" subtitle={title} onClose={onClose} size="xl"
      footer={<>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button disabled={!data} onClick={() => data && printForm(data.form, photo && new URL(photo, window.location.origin).href, data.submitted_at)}>
          <Printer className="h-4 w-4 mr-1.5" />Print
        </Button>
      </>}>
      {error && <Alert type="error" message={error} />}
      {!data && !error && <div className="flex justify-center py-8"><Spinner /></div>}
      {s && (
        <div className="space-y-5 text-sm">
          <div className="flex gap-4">
            <dl className="grid flex-1 grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {s.fields.map(([k, v]) => (
                <div key={k}><dt className="text-gray-500">{k}</dt><dd className="font-medium text-gray-900 whitespace-pre-line break-words">{v}</dd></div>
              ))}
            </dl>
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo} alt="Candidate" className="h-32 w-28 shrink-0 rounded-lg border object-cover" />
            )}
          </div>
          {s.tables.map((t) => (
            <div key={t.title}>
              <p className="mb-2 font-semibold text-gray-900">{t.title}</p>
              <div className="overflow-x-auto">
                <table className="w-full border border-gray-200 text-xs">
                  <thead className="bg-gray-50"><tr>{t.head.map((h) => <th key={h} className="border border-gray-200 px-2 py-1 text-left">{h}</th>)}</tr></thead>
                  <tbody>{t.body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border border-gray-200 px-2 py-1">{c || "—"}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </div>
          ))}
          <p className="text-xs text-gray-500">Submitted {data?.submitted_at} · Declaration {data?.form.declaration_accepted ? "accepted" : "not accepted"}</p>
        </div>
      )}
    </Modal>
  );
}
