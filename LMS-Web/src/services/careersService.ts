import { caseData } from "@/lib/textCase";
// Public careers portal API (no login). Plain fetch: the portal must never
// carry an HRMS session or redirect to the HRMS login on errors.
const BASE = "/api/careers";

export interface PortalCompany { slug: string; name: string | null; careers_url: string | null; compc: number }

export interface PublicJob {
  job_id: number;
  job_title: string;
  department: string | null;
  location: string | null;
  employment_type: string | null;
  work_mode: string | null;
  job_desc: string | null;
  skills_req: string | null;
  nice_to_have_skills: string | null;
  min_experience_years: number | null;
  education_req: string | null;
  posted_on: string | null;
}

export interface EducationRow { level: string; degree: string; institution: string; year: string; grade: string }
export interface TrainingRow { title: string; institute: string; duration: string; year: string }
export interface ExperienceRow { organization: string; designation: string; start_date: string; end_date: string; reason_for_leaving: string }
export interface ContactRow { name: string; relation: string; landline: string; mobile: string }
export interface ReferenceRow { name: string; designation_department: string; organization_address: string; mobile: string }
export interface YesNo { answer: "Y" | "N" | ""; details: string }

export interface ApplicationForm {
  name: string; father_name: string; marital_status: string; cnic: string; dob: string; eobi_no: string;
  gender: string; nationality: string; religion: string; blood_group: string;
  mobile: string; landline: string; email: string; current_address: string; permanent_address: string;
  city: string; linkedin: string; portfolio: string;
  current_designation: string; current_company: string;
  total_experience_years: string; relevant_experience_years: string; non_relevant_experience_years: string;
  summary: string; skills: string[]; languages: string; certifications: string;
  education: EducationRow[]; trainings: TrainingRow[]; experience: ExperienceRow[];
  next_of_kin: ContactRow; emergency_contacts: ContactRow[]; references: ReferenceRow[];
  declarations: Record<string, YesNo>;
  declaration_accepted: boolean;
}

export interface ExtractedProfile {
  name?: string; email?: string; mobile?: string; location?: string; summary?: string;
  current_designation?: string; current_company?: string; skills?: string[];
  education?: EducationRow[]; experience?: ExperienceRow[];
}

export interface CvUploadResult {
  upload_token: string;
  file_name: string;
  status: "ok" | "partial" | "failed" | "unsupported";
  message: string;
  profile: ExtractedProfile | null;
}

export interface ApplyResult { application_id: number; reference: string; job_title: string; company: string | null }

/** A 422 from the apply form: field is the first bad field, fields maps each field path to its message. */
export class FormError extends Error {
  constructor(message: string, public field: string | null, public fields: Record<string, string>) { super(message); }
}

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof body?.detail === "string" ? body.detail : `Request failed (${res.status})`;
    if (res.status === 422 && body?.errors && typeof body.errors === "object") throw new FormError(msg, body.field ?? null, body.errors);
    throw new Error(msg);
  }
  return caseData(body as T);
}

const enc = encodeURIComponent;

export const listPortals = () =>
  fetch(BASE).then((r) => readJson<{ companies: PortalCompany[] }>(r));

export const getPortal = (slug: string) =>
  fetch(`${BASE}/${enc(slug)}`).then((r) => readJson<{ company: PortalCompany; jobs: PublicJob[] }>(r));

export const getPublicJob = (slug: string, jobId: string | number) =>
  fetch(`${BASE}/${enc(slug)}/jobs/${enc(String(jobId))}`).then((r) => readJson<{ company: PortalCompany; job: PublicJob }>(r));

/** Uploads the CV with progress (XHR, since fetch has no upload progress). */
export function uploadCv(slug: string, file: File, onProgress: (pct: number) => void): Promise<CvUploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}/${enc(slug)}/cv`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let body: { detail?: string } & Partial<CvUploadResult> = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* non-JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as CvUploadResult);
      else reject(new Error(body.detail || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Network error — please check your connection and try again."));
    const fd = new FormData();
    fd.append("file", file);
    xhr.send(fd);
  });
}

export function submitApplication(
  slug: string,
  payload: { job_id: number; upload_token: string; cv_file_name: string; source: string | null; form: ApplicationForm },
  photo: File | null,
) {
  const fd = new FormData();
  fd.append("data", JSON.stringify(payload));
  if (photo) fd.append("photo", photo);
  return fetch(`${BASE}/${enc(slug)}/apply`, { method: "POST", body: fd }).then((r) => readJson<ApplyResult>(r));
}
