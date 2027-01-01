"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft, Briefcase, Building2, CheckCircle2, Clock, ExternalLink, FileText, GraduationCap,
  Loader2, MapPin, Plus, Search, Trash2, UploadCloud, AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Alert } from "@/components/ui/Alert";
import { Spinner } from "@/components/ui/Spinner";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import {
  getPortal, getPublicJob, listPortals, uploadCv, submitApplication, FormError,
  type ApplicationForm, type ContactRow, type CvUploadResult, type EducationRow, type ExperienceRow,
  type PortalCompany, type PublicJob, type ReferenceRow, type TrainingRow,
} from "@/services/careersService";

// ─── Form model ─────────────────────────────────────────────────────────────

const EDU_LEVELS = ["Matric", "Intermediate", "Graduation", "Masters", "Post Graduate", "Other"];
const blankEdu = (level = ""): EducationRow => ({ level, degree: "", institution: "", year: "", grade: "" });
const blankTraining = (): TrainingRow => ({ title: "", institute: "", duration: "", year: "" });
const blankExp = (): ExperienceRow => ({ organization: "", designation: "", start_date: "", end_date: "", reason_for_leaving: "" });
const blankContact = (): ContactRow => ({ name: "", relation: "", landline: "", mobile: "" });
const blankRef = (): ReferenceRow => ({ name: "", designation_department: "", organization_address: "", mobile: "" });

/** Yes/No questions of the Pre-Employment form; keys match the backend schema. */
const declarationQuestions = (company: string) => [
  { key: "service_bond", q: "Are you under any service bond with your current employer?" },
  { key: "army_reservist", q: "Are you a reservist in the Army?" },
  { key: "illness", q: "Do you have any disease, chronic illness or disability that prevents you from completing your work responsibilities?" },
  { key: "convicted", q: "Have you ever been convicted for any criminal offence?" },
  { key: "terminated", q: "Have you ever been terminated in any previous employment?" },
  { key: "disciplinary", q: "Has there ever been any disciplinary action against you in previous employment?" },
  { key: "applied_before", q: `Have you previously applied to / been interviewed at ${company}?` },
  { key: "employed_before", q: `Have you previously been employed at ${company} or a group company?`, hint: "Previous emp. No, designation, department, location, reason for leaving" },
  { key: "relative_working", q: `Do you have any relative working for ${company} or the group?`, hint: "Name, designation, department, location, relation" },
];

const emptyForm = (): ApplicationForm => ({
  name: "", father_name: "", marital_status: "", cnic: "", dob: "", eobi_no: "",
  gender: "", nationality: "Pakistani", religion: "", blood_group: "",
  mobile: "", landline: "", email: "", current_address: "", permanent_address: "",
  city: "", linkedin: "", portfolio: "",
  current_designation: "", current_company: "",
  total_experience_years: "", relevant_experience_years: "", non_relevant_experience_years: "",
  summary: "", skills: [], languages: "", certifications: "",
  education: [blankEdu("Matric"), blankEdu("Intermediate"), blankEdu("Graduation")],
  trainings: [], experience: [blankExp()],
  next_of_kin: blankContact(), emergency_contacts: [blankContact(), blankContact()], references: [blankRef(), blankRef()],
  declarations: {}, declaration_accepted: false,
});

const STEPS = ["Job", "Upload CV", "Personal", "Professional", "Additional", "Review"] as const;
type Step = 0 | 1 | 2 | 3 | 4 | 5;

const CNIC_RE = /^\d{5}-?\d{7}-?\d$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_RE = /^\+?[\d\s-]{7,20}$/;
// Same rule as the server: 0-60 years, at most 1 decimal.
const YEARS_RE = /^\d{1,2}(\.\d)?$/;
const YEARS_FIELDS = ["total_experience_years", "relevant_experience_years", "non_relevant_experience_years"] as const;
const YEARS_MSG = "Experience must be a number of years, e.g. 0 or 1.5";
// Which step shows a field, so a server 422 can open the right page. Not listed: step 3 or 4 by prefix below.
const STEP2_FIELDS = new Set(["name", "father_name", "marital_status", "cnic", "dob", "eobi_no", "gender", "nationality",
  "religion", "blood_group", "mobile", "landline", "email", "current_address", "permanent_address", "city", "linkedin", "portfolio"]);
const STEP4_PREFIXES = ["next_of_kin", "emergency_contacts", "references", "declarations"];
const stepOfField = (field: string): Step => {
  if (field === "job_id" || field === "upload_token" || field === "cv_file_name") return 1;
  if (field === "declaration_accepted") return 5;
  if (STEP2_FIELDS.has(field)) return 2;
  return STEP4_PREFIXES.some((p) => field === p || field.startsWith(`${p}.`)) ? 4 : 3;
};
const CV_ACCEPT = ".pdf,.doc,.docx";
const CV_MAX_MB = 5;

const hasText = (o: object) => Object.values(o).some((v) => typeof v === "string" && v.trim());

// ─── Small building blocks ──────────────────────────────────────────────────

function Section({ title, children, icon }: { title: string; children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-sm">
      <h3 className="flex items-center gap-2 text-base font-semibold text-ink mb-4">{icon}{title}</h3>
      {children}
    </section>
  );
}

function TextArea({ label, value, onChange, rows = 3, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-gray-700">{label}</label>
      <textarea
        className="w-full px-4 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
        rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  return (
    <ol className="flex items-center gap-1 sm:gap-2 mb-6 overflow-x-auto pb-1" aria-label="Application progress">
      {STEPS.map((label, i) => {
        const done = i < step, current = i === step;
        return (
          <li key={label} className="flex items-center gap-1 sm:gap-2 shrink-0" aria-current={current ? "step" : undefined}>
            <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
              done ? "bg-emerald-500 text-white" : current ? "bg-brand text-white" : "bg-gray-200 text-gray-500"}`}>
              {done ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
            </span>
            <span className={`text-xs sm:text-sm ${current ? "font-semibold text-ink" : "text-gray-500"} ${current ? "" : "hidden md:inline"}`}>{label}</span>
            {i < STEPS.length - 1 && <span className="h-px w-4 sm:w-8 bg-gray-300" />}
          </li>
        );
      })}
    </ol>
  );
}

function JobMeta({ job }: { job: PublicJob }) {
  const bits = [
    job.department && { icon: <Building2 className="h-3.5 w-3.5" />, text: job.department },
    job.location && { icon: <MapPin className="h-3.5 w-3.5" />, text: job.location },
    job.employment_type && { icon: <Briefcase className="h-3.5 w-3.5" />, text: job.employment_type },
    job.work_mode && { icon: <Clock className="h-3.5 w-3.5" />, text: job.work_mode },
  ].filter(Boolean) as { icon: React.ReactNode; text: string }[];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500">
      {bits.map((b) => <span key={b.text} className="inline-flex items-center gap-1">{b.icon}{b.text}</span>)}
    </div>
  );
}

function JobDetails({ job }: { job: PublicJob }) {
  const rows: [string, string | null][] = [
    ["Job description & responsibilities", job.job_desc],
    ["Required skills", job.skills_req],
    ["Nice to have", job.nice_to_have_skills],
    ["Qualification", job.education_req],
    ["Experience", job.min_experience_years != null ? `${job.min_experience_years}+ years` : null],
  ];
  return (
    <dl className="space-y-4">
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-semibold capitalize tracking-wide text-gray-500">{k}</dt>
          <dd className="mt-1 whitespace-pre-line text-gray-800">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ─── Main ───────────────────────────────────────────────────────────────────

export function ApplyPortal() {
  const params = useSearchParams();
  // A bare /apply (no ?company=) uses this server's only enabled portal, or lets the candidate pick one.
  const [picked, setPicked] = useState("");
  const [choices, setChoices] = useState<PortalCompany[] | null>(null);
  const slug = ((params.get("company") || "").trim() || picked).toLowerCase();
  const source = params.get("source");
  const jobParam = params.get("job");

  const [company, setCompany] = useState<PortalCompany | null>(null);
  const [jobs, setJobs] = useState<PublicJob[]>([]);
  const [job, setJob] = useState<PublicJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [jobNotice, setJobNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const [step, setStep] = useState<Step>(0);
  const [form, setForm] = useState<ApplicationForm>(emptyForm);
  const [cv, setCv] = useState<CvUploadResult | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [parsing, setParsing] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [skillsText, setSkillsText] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ reference: string; job_title: string } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const companyName = company?.name || "our company";

  useEffect(() => {
    (async () => {
      try {
        if (!slug) {
          const { companies } = await listPortals();
          if (companies.length === 1) { setPicked(companies[0].slug); return; }
          if (companies.length > 1) setChoices(companies);
          else setFatal("Online applications are not open at the moment.");
          setLoading(false);
          return;
        }
        const res = await getPortal(slug);
        setCompany(res.company);
        setJobs(res.jobs);
        if (jobParam) {
          try {
            const j = await getPublicJob(slug, jobParam);
            setJob(j.job);
          } catch (e) {
            setJobNotice(e instanceof Error ? e.message : "This position is not available.");
          }
        }
      } catch (e) {
        setFatal(e instanceof Error ? e.message : "This careers portal is not available.");
      } finally {
        setLoading(false);
      }
    })();
  }, [slug, jobParam]);

  const scrollTop = () => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const go = (s: Step) => { setError(null); setErrors({}); setStep(s); scrollTop(); };
  const set = <K extends keyof ApplicationForm>(k: K, v: ApplicationForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setRow = <K extends "education" | "trainings" | "experience" | "emergency_contacts" | "references">(
    k: K, i: number, patch: Partial<ApplicationForm[K][number]>,
  ) => setForm((f) => ({ ...f, [k]: (f[k] as object[]).map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

  const filteredJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((j) => [j.job_title, j.department, j.location, j.employment_type].some((v) => v?.toLowerCase().includes(q)));
  }, [jobs, query]);

  // ── CV ──
  const applyExtracted = useCallback((r: CvUploadResult) => {
    const p = r.profile;
    if (!p) return;
    setForm((f) => ({
      ...f,
      name: f.name || p.name || "",
      email: f.email || p.email || "",
      mobile: f.mobile || p.mobile || "",
      city: f.city || p.location || "",
      summary: f.summary || p.summary || "",
      current_designation: f.current_designation || p.current_designation || "",
      current_company: f.current_company || p.current_company || "",
      skills: f.skills.length ? f.skills : (p.skills || []),
      education: p.education?.length && !f.education.some(hasText) ? p.education : f.education,
      experience: p.experience?.length && !f.experience.some(hasText) ? p.experience : f.experience,
    }));
    if (p.skills?.length) setSkillsText((t) => t || p.skills!.join(", "));
  }, []);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (!ext || !["pdf", "doc", "docx"].includes(ext)) { setError("Please upload a PDF, DOC or DOCX file."); return; }
    if (file.size > CV_MAX_MB * 1024 * 1024) { setError(`Your CV must be smaller than ${CV_MAX_MB} MB.`); return; }
    setCv(null);
    setUploadPct(0);
    try {
      const res = await uploadCv(slug, file, (pct) => { setUploadPct(pct); if (pct >= 100) setParsing(true); });
      setCv(res);
      applyExtracted(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploadPct(null);
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  // ── Validation per step (server validates again) ──
  function validate(s: Step): boolean {
    const e: Record<string, string> = {};
    if (s === 1 && !cv) e.cv = "Please upload your CV to continue.";
    if (s === 2) {
      if (form.name.trim().length < 2) e.name = "Full name is required";
      if (!EMAIL_RE.test(form.email.trim())) e.email = "Enter a valid email address";
      if (!MOBILE_RE.test(form.mobile.trim())) e.mobile = "Enter a valid mobile number";
      if (form.cnic.trim() && !CNIC_RE.test(form.cnic.trim())) e.cnic = "CNIC must be 13 digits, e.g. 42101-1234567-1";
      if (photo && !["image/jpeg", "image/png"].includes(photo.type)) e.photo = "Photo must be JPEG or PNG";
      if (photo && photo.size > 2 * 1024 * 1024) e.photo = "Photo must be smaller than 2 MB";
    }
    if (s === 3) {
      for (const k of YEARS_FIELDS) {
        const v = form[k].trim();
        if (v && (!YEARS_RE.test(v) || Number(v) > 60)) e[k] = YEARS_MSG;
      }
    }
    if (s === 5 && !form.declaration_accepted) e.declaration = "Please confirm the declaration to submit.";
    setErrors(e);
    if (Object.keys(e).length) { setError(Object.values(e)[0]); scrollTop(); return false; }
    return true;
  }

  const next = () => { if (validate(step)) go((step + 1) as Step); };

  async function handleSubmit() {
    if (!job || !cv) return;
    if (!validate(2)) { setStep(2); return; }
    if (!validate(3)) { setStep(3); return; }
    if (!validate(5)) return;
    setSubmitting(true);
    setError(null);
    const clean = <T extends object>(rows: T[]) => rows.filter(hasText);
    const declarations = Object.fromEntries(
      Object.entries(form.declarations).map(([k, v]) => [k, { answer: v.answer || null, details: v.details }]),
    );
    try {
      const res = await submitApplication(slug, {
        job_id: job.job_id,
        upload_token: cv.upload_token,
        cv_file_name: cv.file_name,
        source,
        form: {
          ...form,
          skills: skillsText.split(",").map((x) => x.trim()).filter(Boolean),
          education: clean(form.education), trainings: clean(form.trainings), experience: clean(form.experience),
          emergency_contacts: clean(form.emergency_contacts), references: clean(form.references),
          declarations: declarations as ApplicationForm["declarations"],
        },
      }, photo);
      setDone({ reference: res.reference, job_title: res.job_title });
      scrollTop();
    } catch (e) {
      const fields = e instanceof FormError ? e.fields : null;
      if (fields && Object.keys(fields).length) {
        // Open the page of the first bad field and mark every field the server named.
        setStep(stepOfField(e instanceof FormError && e.field ? e.field : Object.keys(fields)[0]));
        const cap = Object.fromEntries(Object.entries(fields).map(([k, m]) => [k, m.charAt(0).toUpperCase() + m.slice(1)]));
        setErrors({ ...cap, ...(cap.declaration_accepted ? { declaration: cap.declaration_accepted } : {}) });
      }
      setError(e instanceof Error ? e.message : "Submission failed. Please try again.");
      scrollTop();
    } finally {
      setSubmitting(false);
    }
  }

  // ── Render ──
  const header = (
    <header className="border-b border-gray-200 bg-white/90 backdrop-blur sticky top-0 z-10">
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
        {company && <CompanyLogo compc={company.compc} className="h-9 w-auto max-w-[120px]" />}
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink">{company?.name || "Careers"}</p>
          <p className="text-xs text-gray-500">Careers · online application</p>
        </div>
        {company?.careers_url && (
          <a href={company.careers_url} className="ml-auto inline-flex items-center gap-1 text-sm text-brand hover:underline" rel="noopener">
            Careers site <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    </header>
  );

  const shell = (body: React.ReactNode) => (
    <div className="min-h-screen bg-gradient-to-b from-brand-soft/60 to-gray-50">
      {header}
      <main ref={topRef} className="mx-auto max-w-5xl px-4 py-6 sm:py-10 scroll-mt-20">{body}</main>
    </div>
  );

  if (loading) return shell(<div className="flex justify-center py-24"><Spinner /></div>);
  if (fatal) {
    return shell(
      <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" />
        <h1 className="mt-3 text-lg font-semibold text-ink">Portal unavailable</h1>
        <p className="mt-2 text-gray-600">{fatal}</p>
      </div>,
    );
  }

  if (!slug && choices) {
    return shell(
      <div className="mx-auto max-w-lg">
        <h1 className="text-2xl font-semibold text-ink">Choose a company</h1>
        <ul className="mt-4 space-y-3">
          {choices.map((c) => (
            <li key={c.slug}>
              <button type="button" onClick={() => { setLoading(true); setPicked(c.slug); }}
                className="flex w-full items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-sm hover:border-brand">
                <CompanyLogo compc={c.compc} className="h-9 w-auto max-w-[120px]" />
                <span className="font-medium text-ink">{c.name || c.slug}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>,
    );
  }

  if (done) {
    return shell(
      <div className="mx-auto max-w-xl rounded-2xl border border-emerald-200 bg-white p-8 text-center shadow-sm">
        <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
        <h1 className="mt-4 text-2xl font-semibold text-ink">Your application has been submitted successfully!</h1>
        <p className="mt-3 text-gray-600">
          Thank you for your interest in joining {companyName}. Your application for <strong>{done.job_title}</strong> has
          been received and will be reviewed by our recruitment team.
        </p>
        <div className="mt-6 inline-block rounded-xl bg-gray-50 px-5 py-3">
          <p className="text-xs capitalize tracking-wide text-gray-500">Application reference</p>
          <p className="text-xl font-mono font-semibold text-ink">{done.reference}</p>
        </div>
        <p className="mt-4 text-sm text-gray-500">Please keep this reference for any follow-up.</p>
        {company?.careers_url && (
          <a href={company.careers_url} className="mt-6 inline-flex items-center gap-1 text-brand hover:underline">
            Back to careers <ExternalLink className="h-4 w-4" />
          </a>
        )}
      </div>,
    );
  }

  // Job list (no job chosen yet)
  if (!job) {
    return shell(
      <>
        <div className="mb-6">
          <h1 className="text-2xl sm:text-3xl font-semibold text-ink">Open positions at {companyName}</h1>
          <p className="mt-1 text-gray-600">Choose a role to see the details and apply online.</p>
        </div>
        {jobNotice && <div className="mb-4"><Alert type="error" message={`${jobNotice} You can apply for another open position below.`} onClose={() => setJobNotice(null)} /></div>}
        {jobs.length > 3 && (
          <div className="relative mb-4 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input aria-label="Search jobs" placeholder="Search by title, department or location" value={query}
              onChange={(e) => setQuery(e.target.value)} className="pl-9" />
          </div>
        )}
        {filteredJobs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center text-gray-500">
            There are no open positions right now. Please check back later.
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {filteredJobs.map((j) => (
              <li key={j.job_id}>
                <button onClick={() => { setJob(j); go(0); }}
                  className="h-full w-full rounded-2xl border border-gray-200 bg-white p-5 text-left shadow-sm transition hover:border-brand hover:shadow-md focus:outline-none focus:ring-2 focus:ring-brand">
                  <p className="text-lg font-semibold text-ink">{j.job_title}</p>
                  <div className="mt-2"><JobMeta job={j} /></div>
                  {j.job_desc && <p className="mt-3 line-clamp-3 text-sm text-gray-600">{j.job_desc}</p>}
                  <span className="mt-4 inline-block text-sm font-medium text-brand">View & apply →</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </>,
    );
  }

  const fieldErr = (k: string) => errors[k];
  // Number field for years: 0-60, step 0.1; maxLength trims pasted text ("12.5" is 4 characters).
  const yearsProps = (k: (typeof YEARS_FIELDS)[number]) => ({
    type: "number", inputMode: "decimal" as const, min: 0, max: 60, step: 0.1, maxLength: 4, placeholder: "0 if fresh",
    value: form[k], error: fieldErr(k),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value.slice(0, 4)),
  });

  return shell(
    <>
      <div className="mb-4 flex items-start gap-3">
        <button onClick={() => (step === 0 ? setJob(null) : go((step - 1) as Step))}
          className="mt-1 rounded-lg p-1 text-gray-500 hover:bg-white hover:text-gray-800" aria-label="Back">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold text-ink">{job.job_title}</h1>
          <JobMeta job={job} />
        </div>
      </div>

      <Stepper step={step} />
      {error && <div className="mb-4"><Alert type="error" message={error} onClose={() => setError(null)} /></div>}

      <div className="space-y-5">
        {step === 0 && (
          <Section title="About This Role" icon={<Briefcase className="h-5 w-5 text-brand" />}>
            <JobDetails job={job} />
            <div className="mt-6 flex flex-wrap gap-3">
              <Button onClick={() => go(1)}>Apply now</Button>
              {jobs.length > 1 && <Button variant="ghost" onClick={() => setJob(null)}>See other positions</Button>}
            </div>
          </Section>
        )}

        {step === 1 && (
          <Section title="Upload Your CV" icon={<FileText className="h-5 w-5 text-brand" />}>
            <p className="mb-4 text-sm text-gray-600">
              We&apos;ll read your CV and fill in the application for you. You can review and correct everything before submitting.
            </p>
            <div
              role="button" tabIndex={0}
              onClick={() => fileRef.current?.click()}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileRef.current?.click(); }}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files?.[0]); }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
                dragOver ? "border-brand bg-brand-soft" : "border-gray-300 hover:border-brand hover:bg-gray-50"}`}
            >
              {uploadPct !== null ? (
                parsing ? (
                  <>
                    <Loader2 className="h-10 w-10 animate-spin text-brand" />
                    <p className="mt-3 font-medium text-ink">Reading your CV…</p>
                    <p className="text-sm text-gray-500">This can take up to a minute.</p>
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-10 w-10 text-brand" />
                    <p className="mt-3 font-medium text-ink">Uploading… {uploadPct}%</p>
                    <div className="mt-3 h-2 w-56 overflow-hidden rounded-full bg-gray-200">
                      <div className="h-full bg-brand transition-all" style={{ width: `${uploadPct}%` }} />
                    </div>
                  </>
                )
              ) : (
                <>
                  <UploadCloud className="h-10 w-10 text-gray-400" />
                  <p className="mt-3 font-medium text-ink">Drag & drop your CV here, or click to browse</p>
                  <p className="text-sm text-gray-500">PDF, DOC or DOCX · up to {CV_MAX_MB} MB</p>
                </>
              )}
              <input ref={fileRef} type="file" accept={CV_ACCEPT} className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
            </div>

            {cv && (
              <div className={`mt-4 rounded-xl border px-4 py-3 text-sm ${
                cv.status === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
                <p className="font-medium flex items-center gap-2">
                  {cv.status === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                  <span className="normal-case">{cv.file_name}</span>
                </p>
                <p className="mt-1">{cv.message}</p>
              </div>
            )}
            <div className="mt-6 flex gap-3">
              <Button onClick={next} disabled={uploadPct !== null}>Continue</Button>
            </div>
          </Section>
        )}

        {step === 2 && (
          <>
            <Section title="Personal Information">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Full name *" value={form.name} error={fieldErr("name")} onChange={(e) => set("name", e.target.value)} autoComplete="name" />
                <Input label="Father's / husband's name" value={form.father_name} error={fieldErr("father_name")} onChange={(e) => set("father_name", e.target.value)} />
                <Input label="CNIC" placeholder="42101-1234567-1" value={form.cnic} error={fieldErr("cnic")} onChange={(e) => set("cnic", e.target.value)} inputMode="numeric" />
                <Input label="Date of birth" type="date" value={form.dob} error={fieldErr("dob")} onChange={(e) => set("dob", e.target.value)} />
                <Select label="Gender" value={form.gender} onChange={(e) => set("gender", e.target.value)}
                  options={[{ value: "", label: "Select" }, { value: "Male", label: "Male" }, { value: "Female", label: "Female" }, { value: "Other", label: "Other" }]} />
                <Select label="Marital status" value={form.marital_status} onChange={(e) => set("marital_status", e.target.value)}
                  options={[{ value: "", label: "Select" }, ...["Single", "Married", "Divorced", "Widowed"].map((v) => ({ value: v, label: v }))]} />
                <Input label="Nationality" value={form.nationality} error={fieldErr("nationality")} onChange={(e) => set("nationality", e.target.value)} />
                <Input label="Religion" value={form.religion} error={fieldErr("religion")} onChange={(e) => set("religion", e.target.value)} />
                <Select label="Blood group" value={form.blood_group} onChange={(e) => set("blood_group", e.target.value)}
                  options={[{ value: "", label: "Select" }, ...["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((v) => ({ value: v, label: v }))]} />
                <Input label="EOBI no." value={form.eobi_no} error={fieldErr("eobi_no")} onChange={(e) => set("eobi_no", e.target.value)} />
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="block text-sm font-medium text-gray-700">Photograph (optional, JPEG/PNG, max 2 MB)</label>
                  <input type="file" accept="image/jpeg,image/png" onChange={(e) => setPhoto(e.target.files?.[0] || null)}
                    className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-soft file:px-3 file:py-2 file:text-brand" />
                  {fieldErr("photo") && <p className="text-sm text-red-500">{fieldErr("photo")}</p>}
                </div>
              </div>
            </Section>
            <Section title="Contact Details">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Mobile no. *" value={form.mobile} error={fieldErr("mobile")} onChange={(e) => set("mobile", e.target.value)} inputMode="tel" autoComplete="tel" />
                <Input label="Landline no." value={form.landline} error={fieldErr("landline")} onChange={(e) => set("landline", e.target.value)} inputMode="tel" />
                <Input label="Email address *" type="email" value={form.email} error={fieldErr("email")} onChange={(e) => set("email", e.target.value)} autoComplete="email" />
                <Input label="City" value={form.city} error={fieldErr("city")} onChange={(e) => set("city", e.target.value)} />
                <div className="sm:col-span-2"><TextArea label="Current address" rows={2} value={form.current_address} onChange={(v) => set("current_address", v)} /></div>
                <div className="sm:col-span-2"><TextArea label="Permanent address" rows={2} value={form.permanent_address} onChange={(v) => set("permanent_address", v)} /></div>
                <Input label="LinkedIn profile" value={form.linkedin} error={fieldErr("linkedin")} onChange={(e) => set("linkedin", e.target.value)} placeholder="https://linkedin.com/in/…" />
                <Input label="Portfolio / website" value={form.portfolio} error={fieldErr("portfolio")} onChange={(e) => set("portfolio", e.target.value)} />
              </div>
            </Section>
          </>
        )}

        {step === 3 && (
          <>
            <Section title="Professional Summary" icon={<Briefcase className="h-5 w-5 text-brand" />}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Current / last designation" value={form.current_designation} error={fieldErr("current_designation")} onChange={(e) => set("current_designation", e.target.value)} />
                <Input label="Current / last company" value={form.current_company} error={fieldErr("current_company")} onChange={(e) => set("current_company", e.target.value)} />
                <Input label="Total experience (years)" {...yearsProps("total_experience_years")} />
                <div className="grid grid-cols-2 gap-3">
                  <Input label="Relevant" {...yearsProps("relevant_experience_years")} />
                  <Input label="Non-relevant" {...yearsProps("non_relevant_experience_years")} />
                </div>
                <div className="sm:col-span-2"><TextArea label="Summary" value={form.summary} onChange={(v) => set("summary", v)} /></div>
                <div className="sm:col-span-2"><Input label="Skills (comma separated)" value={skillsText} onChange={(e) => setSkillsText(e.target.value)} /></div>
                <Input label="Languages" value={form.languages} error={fieldErr("languages")} onChange={(e) => set("languages", e.target.value)} />
                <Input label="Certifications" value={form.certifications} error={fieldErr("certifications")} onChange={(e) => set("certifications", e.target.value)} />
              </div>
            </Section>

            <Section title="Education" icon={<GraduationCap className="h-5 w-5 text-brand" />}>
              <div className="space-y-4">
                {form.education.map((r, i) => (
                  <div key={i} className="grid grid-cols-2 gap-3 rounded-xl bg-gray-50 p-3 sm:grid-cols-6">
                    <Select aria-label="Qualification" value={r.level} onChange={(e) => setRow("education", i, { level: e.target.value })}
                      options={[{ value: "", label: "Level" }, ...EDU_LEVELS.map((v) => ({ value: v, label: v }))]} />
                    <div className="col-span-1 sm:col-span-2"><Input aria-label="Degree / certificate" placeholder="Degree / certificate" value={r.degree} onChange={(e) => setRow("education", i, { degree: e.target.value })} /></div>
                    <div className="col-span-2 sm:col-span-2"><Input aria-label="Institution" placeholder="Institution" value={r.institution} onChange={(e) => setRow("education", i, { institution: e.target.value })} /></div>
                    <div className="flex gap-2">
                      <Input aria-label="Year" placeholder="Year" value={r.year} onChange={(e) => setRow("education", i, { year: e.target.value })} />
                      <Input aria-label="GPA / %" placeholder="GPA/%" value={r.grade} onChange={(e) => setRow("education", i, { grade: e.target.value })} />
                      <button aria-label="Remove" className="text-gray-400 hover:text-red-500" onClick={() => set("education", form.education.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                ))}
                {form.education.length < 10 && (
                  <Button variant="secondary" size="sm" onClick={() => set("education", [...form.education, blankEdu()])}><Plus className="h-4 w-4 mr-1" />Add qualification</Button>
                )}
              </div>
            </Section>

            <Section title="Training(S) Completed">
              <div className="space-y-3">
                {form.trainings.map((r, i) => (
                  <div key={i} className="grid grid-cols-2 gap-3 rounded-xl bg-gray-50 p-3 sm:grid-cols-5">
                    <div className="col-span-2"><Input aria-label="Title" placeholder="Title" value={r.title} onChange={(e) => setRow("trainings", i, { title: e.target.value })} /></div>
                    <Input aria-label="Institute" placeholder="Institute" value={r.institute} onChange={(e) => setRow("trainings", i, { institute: e.target.value })} />
                    <Input aria-label="Duration" placeholder="Duration" value={r.duration} onChange={(e) => setRow("trainings", i, { duration: e.target.value })} />
                    <div className="flex gap-2">
                      <Input aria-label="Year" placeholder="Year" value={r.year} onChange={(e) => setRow("trainings", i, { year: e.target.value })} />
                      <button aria-label="Remove" className="text-gray-400 hover:text-red-500" onClick={() => set("trainings", form.trainings.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                ))}
                {form.trainings.length < 10 && (
                  <Button variant="secondary" size="sm" onClick={() => set("trainings", [...form.trainings, blankTraining()])}><Plus className="h-4 w-4 mr-1" />Add training</Button>
                )}
              </div>
            </Section>

            <Section title="Experience (Start With Current / Last Employment)">
              <div className="space-y-3">
                {form.experience.map((r, i) => (
                  <div key={i} className="grid grid-cols-2 gap-3 rounded-xl bg-gray-50 p-3 sm:grid-cols-6">
                    <div className="col-span-2"><Input aria-label="Organization" placeholder="Organization" value={r.organization} onChange={(e) => setRow("experience", i, { organization: e.target.value })} /></div>
                    <div className="col-span-2 sm:col-span-1"><Input aria-label="Designation" placeholder="Designation" value={r.designation} onChange={(e) => setRow("experience", i, { designation: e.target.value })} /></div>
                    <Input aria-label="Start date" placeholder="Start" value={r.start_date} onChange={(e) => setRow("experience", i, { start_date: e.target.value })} />
                    <Input aria-label="End date" placeholder="End" value={r.end_date} onChange={(e) => setRow("experience", i, { end_date: e.target.value })} />
                    <div className="flex gap-2 col-span-2 sm:col-span-1">
                      <Input aria-label="Reason for leaving" placeholder="Reason for leaving" value={r.reason_for_leaving} onChange={(e) => setRow("experience", i, { reason_for_leaving: e.target.value })} />
                      <button aria-label="Remove" className="text-gray-400 hover:text-red-500" onClick={() => set("experience", form.experience.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                ))}
                {form.experience.length < 15 && (
                  <Button variant="secondary" size="sm" onClick={() => set("experience", [...form.experience, blankExp()])}><Plus className="h-4 w-4 mr-1" />Add employment</Button>
                )}
              </div>
            </Section>
          </>
        )}

        {step === 4 && (
          <>
            <Section title="Next Of Kin">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                {(["name", "relation", "landline", "mobile"] as const).map((k) => (
                  <Input key={k} label={k[0].toUpperCase() + k.slice(1)} value={form.next_of_kin[k]}
                    onChange={(e) => set("next_of_kin", { ...form.next_of_kin, [k]: e.target.value })} />
                ))}
              </div>
            </Section>
            <Section title="In Case Of Emergency">
              <div className="space-y-3">
                {form.emergency_contacts.map((r, i) => (
                  <div key={i} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(["name", "relation", "landline", "mobile"] as const).map((k) => (
                      <Input key={k} aria-label={`${k} ${i + 1}`} placeholder={`${i + 1}. ${k[0].toUpperCase() + k.slice(1)}`} value={r[k]}
                        onChange={(e) => setRow("emergency_contacts", i, { [k]: e.target.value })} />
                    ))}
                  </div>
                ))}
              </div>
            </Section>
            <Section title="Professional References (Other Than Relatives)">
              <div className="space-y-3">
                {form.references.map((r, i) => (
                  <div key={i} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <Input aria-label={`Reference ${i + 1} name`} placeholder={`${i + 1}. Name`} value={r.name} onChange={(e) => setRow("references", i, { name: e.target.value })} />
                    <Input aria-label="Designation & department" placeholder="Designation & department" value={r.designation_department} onChange={(e) => setRow("references", i, { designation_department: e.target.value })} />
                    <Input aria-label="Organization name & address" placeholder="Organization & address" value={r.organization_address} onChange={(e) => setRow("references", i, { organization_address: e.target.value })} />
                    <Input aria-label="Mobile" placeholder="Mobile no." value={r.mobile} onChange={(e) => setRow("references", i, { mobile: e.target.value })} />
                  </div>
                ))}
              </div>
            </Section>
            <Section title="Declarations">
              <div className="divide-y divide-gray-100">
                {declarationQuestions(companyName).map(({ key, q, hint }) => {
                  const v = form.declarations[key] || { answer: "", details: "" };
                  const setD = (p: Partial<typeof v>) => set("declarations", { ...form.declarations, [key]: { ...v, ...p } });
                  return (
                    <div key={key} className="py-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-sm text-gray-800">{q}</p>
                        <div className="flex gap-4 shrink-0" role="radiogroup" aria-label={q}>
                          {(["Y", "N"] as const).map((a) => (
                            <label key={a} className="inline-flex items-center gap-1.5 text-sm">
                              <input type="radio" name={key} checked={v.answer === a} onChange={() => setD({ answer: a })} />
                              {a === "Y" ? "Yes" : "No"}
                            </label>
                          ))}
                        </div>
                      </div>
                      {v.answer === "Y" && (
                        <div className="mt-2"><Input aria-label="Details" placeholder={hint || "Please provide details"} value={v.details} onChange={(e) => setD({ details: e.target.value })} /></div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Section>
          </>
        )}

        {step === 5 && (
          <Section title="Review Your Application">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              {([
                ["Position", job.job_title], ["CV", cv?.file_name], ["Name", form.name], ["Father's / Husband's name", form.father_name],
                ["CNIC", form.cnic], ["Date of birth", form.dob], ["Mobile", form.mobile], ["Email", form.email],
                ["City", form.city], ["Current address", form.current_address],
                ["Current designation", form.current_designation], ["Current company", form.current_company],
                ["Total experience", form.total_experience_years && `${form.total_experience_years} years`],
                ["Skills", skillsText],
                ["Education", form.education.filter(hasText).map((e) => [e.level, e.degree, e.institution, e.year].filter(Boolean).join(", ")).join(" · ")],
                ["Experience", form.experience.filter(hasText).map((e) => [e.designation, e.organization].filter(Boolean).join(" at ")).join(" · ")],
                ["Photograph", photo?.name],
              ] as [string, string | undefined][]).filter(([, v]) => v).map(([k, v]) => (
                <div key={k}><dt className="text-gray-500">{k}</dt><dd className="font-medium text-gray-900 break-words">{v}</dd></div>
              ))}
            </dl>
            <p className="mt-4 text-sm text-gray-500">Need to change something? Use the back arrow to edit any step.</p>
            <label className="mt-6 flex items-start gap-3 rounded-xl bg-gray-50 p-4 text-sm text-gray-700">
              <input type="checkbox" className="mt-1" checked={form.declaration_accepted} onChange={(e) => set("declaration_accepted", e.target.checked)} />
              <span>
                I confirm that the information provided above and documents provided to secure employment are correct and genuine to the best of
                my knowledge and belief. I further understand that if any of these is found to be false, forged or fake, it will render my
                employment liable for termination.
              </span>
            </label>
            {fieldErr("declaration") && <p className="mt-2 text-sm text-red-500">{fieldErr("declaration")}</p>}
            <div className="mt-6 flex gap-3">
              <Button onClick={handleSubmit} loading={submitting}>Submit application</Button>
            </div>
          </Section>
        )}

        {step >= 2 && step <= 4 && (
          <div className="flex justify-between">
            <Button variant="ghost" onClick={() => go((step - 1) as Step)}>Back</Button>
            <Button onClick={next}>Continue</Button>
          </div>
        )}
      </div>
    </>,
  );
}
