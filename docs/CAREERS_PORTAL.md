# Careers Portal — external job applications

Candidates apply from a company's own careers website; the application lands in the
existing HRMS **Recruitment** module (Talent Pool + Applications, status `PENDING`,
normal AI scoring, interviews, offers). There is no second pipeline.

## 1. One-time setup per database

Run `Node-LMS-Backend/sql/2026-12-18_careers_portal.sql` once in each tenant schema
(HRMS, HRMS_YDC, …). It only **adds** tables (`RECRUITMENT_PORTAL_CONFIG`,
`RECRUITMENT_PORTAL_JOBS`, `RECRUITMENT_APP_FORMS`) plus a unique index that allows only one
application per candidate per job. Rollback: `sql/rollback/2026-12-18_careers_portal_ROLLBACK.sql`.

Server requirements:
- `Node-LMS-Backend/.env`: `CV_MODEL` set to a model that is still available (the code default
  `gemini-2.5-flash-lite` has been retired). `GEMINI_API_KEY` must be set.
- `LMS-Backend/.venv` with PyMuPDF (+ Tesseract for scanned CVs) — the same venv the CV watcher
  uses. Override the Python path with `CV_PYTHON` if needed.
- Rebuild LMS-Web (its `next.config.ts` now sets a 3-minute API proxy timeout).

## 2. HR configuration (per company)

HRMS → Recruitment → **Jobs** → **Careers Portal** (uses the company selected in the top bar):

| Setting | Example (Dewan Cement) |
|---|---|
| External recruitment portal enabled | ✔ |
| Portal identifier (slug) | `dewan-cement` |
| Name shown to candidates | Dewan Cement Limited |
| Company careers website | https://dewancement.com/careers |
| HRMS application portal URL | https://hrms.d-tech.com.pk |
| Application source label | Dewan Cement Careers Website |

Then, in the Jobs list, tick **On careers portal** for each job to publish. A job is public
only while: portal enabled **and** job ticked **and** job status `OPEN`.
Dewan Sugar, Motors, etc. each get their own row with their own slug, and their settings stay separate.

## 3. Apply Now link format (for website developers)

```
https://hrms.d-tech.com.pk/apply?company=<slug>&job=<job_id>&source=careers
```

| Parameter | Required | Meaning |
|---|---|---|
| `company` | no* | Portal slug from the settings above (e.g. `dewan-cement`). *A bare `/apply` opens the server's only enabled portal, or a company picker when several are enabled — add `company` once more than one company uses the portal |
| `job` | no | HRMS Job ID (shown as `#id` in the Jobs list). Omit to show all open jobs |
| `source` | no | Free label for the channel (e.g. `careers`, `linkedin`); stored with the form |

Example button:

```html
<a href="https://hrms.d-tech.com.pk/apply?company=dewan-cement&job=401&source=careers"
   class="btn">Apply Now</a>
```

The server checks every parameter: an unknown or disabled slug, or a job that is not published, not open,
or belongs to another company, gives a "not available" page. The website never needs database access.
The site can also list jobs itself from the public JSON (read-only, rate limited):
`GET https://hrms.d-tech.com.pk/api/careers/<slug>`.

## 4. Candidate flow

Job → Upload CV (PDF/DOC/DOCX, ≤ 5 MB) → fields auto-filled → Personal → Professional
(education, trainings, experience) → Additional (next of kin, emergency, references,
declarations) → Review + declaration → Submitted (reference `APP-000123`).

The fields are those of the paper *Pre-Employment Application Form*. Only name, email, mobile and the
declaration are mandatory.

## 5. What HR sees

- **Talent Pool**: the candidate profile, with CV and photo. A person is matched by email or mobile
  within the company. For an existing candidate only empty fields are filled; nothing is overwritten.
  The new CV replaces the old one.
- **Applications**: the row has the configured source label. The 📄 icon opens the full
  pre-employment form (printable, with photo).
- AI score: computed in the background exactly like other applications.

## 6. Public API (no login)

| Method | Path | Limit |
|---|---|---|
| GET | `/careers` — enabled portals (slug, name) | 120/min/IP |
| GET | `/careers/:slug` — company + open published jobs | 120/min/IP |
| GET | `/careers/:slug/jobs/:job_id` | 120/min/IP |
| POST | `/careers/:slug/cv` — multipart `file`; returns `upload_token` + extracted fields | 10/15 min/IP |
| POST | `/careers/:slug/apply` — multipart `data` (JSON) + optional `photo` | 5/15 min/IP |

HR (behind the existing HR-admin check): `GET/PUT /recruitment/portal-config?compc=`,
`PUT /recruitment/jobs/:id/portal`, `GET /recruitment/applications/:id/form`, `GET …/photo`.
