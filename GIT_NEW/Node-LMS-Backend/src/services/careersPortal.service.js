/**
 * External careers portal — the public "Apply Now" channel into the EXISTING
 * recruitment pipeline. Nothing here is a second pipeline: candidates are
 * created with recruitment.service createCandidate/updateCandidate,
 * applications with createApplicationForCandidate (status PENDING), CVs are
 * stored with candidateCvTarget/setCandidateCv and AI-scored with
 * evaluateApplication. CV text/OCR is the existing Python cv_extractor
 * (LMS-Backend/AI/extract_cli.py); field extraction is cvEvaluator.extractMetrics.
 *
 * Portal-only data lives in its own tables (sql/2026-12-18_careers_portal.sql).
 */
import oracledb from 'oracledb';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import { getDirectConnection } from '../config/database.js';
import { DOCS_BASE } from './documents.service.js';
import { extractMetrics } from './cvEvaluator.service.js';
import * as rec from './recruitment.service.js';
import { logger } from '../utils/logger.js';
import { branchNameSql } from '../utils/branchName.js';

const OUT = { outFormat: oracledb.OUT_FORMAT_OBJECT };

export const CV_EXTS = ['pdf', 'docx', 'doc'];
export const CV_MAX_BYTES = 5 * 1024 * 1024;
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

// ------------------------------------------------------------------
// File type checks (content, not just the name)
// ------------------------------------------------------------------
const startsWith = (buf, bytes) => buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b);

/** True when the bytes really are the claimed CV type. */
export const cvContentMatches = (buf, ext) => {
  if (!Buffer.isBuffer(buf)) return false;
  if (ext === 'pdf') return startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  if (ext === 'docx') return startsWith(buf, [0x50, 0x4b, 0x03, 0x04]); // zip
  if (ext === 'doc') return startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); // OLE2
  return false;
};

// ------------------------------------------------------------------
// Portal / company resolution
// ------------------------------------------------------------------
const portalRow = (r) => r && ({
  compc: Number(r.COMPC),
  slug: r.SLUG,
  enabled: r.ENABLED === 'Y',
  display_name: r.DISPLAY_NAME || (r.UNIT_NAME ? String(r.UNIT_NAME).trim() : null),
  careers_url: r.CAREERS_URL || null,
  portal_url: r.PORTAL_URL || null,
  source_label: r.SOURCE_LABEL || null,
});

const PORTAL_SQL = `
  SELECT p.COMPC, p.SLUG, p.ENABLED, p.DISPLAY_NAME, p.CAREERS_URL, p.PORTAL_URL, p.SOURCE_LABEL,
         (SELECT u.UNIT_NAME FROM UNIT_MST u WHERE TO_CHAR(u.UNIT_ID) = TO_CHAR(p.COMPC)) AS UNIT_NAME
  FROM RECRUITMENT_PORTAL_CONFIG p`;

/** The ENABLED portal for a public slug, or null (unknown slug or disabled). */
export const getPortalBySlug = async (slug) => {
  const s = String(slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(s)) return null;
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(`${PORTAL_SQL} WHERE p.SLUG = :s AND p.ENABLED = 'Y'`, { s }, OUT);
    return portalRow(r.rows?.[0]) || null;
  } finally {
    await c?.close();
  }
};

/** Enabled portals on this server, for a bare /apply link with no ?company=. */
export const listEnabledPortals = async () => {
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(`${PORTAL_SQL} WHERE p.ENABLED = 'Y' ORDER BY p.SLUG`, {}, OUT);
    return (r.rows || []).map(portalRow);
  } finally {
    await c?.close();
  }
};

/** Source written on the application, e.g. "Dewan Cement Careers Website". */
export const sourceLabel = (portal) =>
  String(portal.source_label || `${portal.display_name || portal.slug} Careers Website`).slice(0, 100);

// ------------------------------------------------------------------
// Public job listings (published + OPEN + this company only)
// ------------------------------------------------------------------
// LCODE repeats per company (2 = "Head Office" for 1-3, "Head Office (Sugar)" for 4): match the job's company first.
export const JOB_LOCATION_SQL = branchNameSql('j.BRNCH', 'j.COMPC');
const PUBLIC_JOB_SQL = `
  SELECT j.JOB_ID, j.JOB_TITLE, j.BRNCH,
         d.DEPT_NAME,
         ${JOB_LOCATION_SQL} AS LOCATION,
         j.EMPLOYMENT_TYPE, j.WORK_MODE, j.JOB_DESC, j.SKILLS_REQ, j.NICE_TO_HAVE_SKILLS,
         j.MIN_EXPERIENCE_YEARS, j.EDUCATION_REQ,
         TO_CHAR(p.PUBLISHED_AT, 'YYYY-MM-DD') AS POSTED_ON
  FROM RECRUITMENT_JOBS j
  JOIN RECRUITMENT_PORTAL_JOBS p ON p.JOB_ID = j.JOB_ID
  LEFT JOIN HR_DEPT d ON TO_CHAR(d.DEPT_NO) = TO_CHAR(j.DEPT_NO) AND TO_CHAR(d.COMPC) = TO_CHAR(j.COMPC)
  WHERE j.COMPC = :c AND j.STATUS = 'OPEN'`;

// Only fields meant for candidates: no salary, internal notes, creator, counts.
const publicJob = (r) => ({
  job_id: Number(r.JOB_ID),
  job_title: r.JOB_TITLE,
  department: r.DEPT_NAME || null,
  location: r.LOCATION ? String(r.LOCATION).trim() : null,
  employment_type: r.EMPLOYMENT_TYPE || null,
  work_mode: r.WORK_MODE || null,
  job_desc: r.JOB_DESC || null,
  skills_req: r.SKILLS_REQ || null,
  nice_to_have_skills: r.NICE_TO_HAVE_SKILLS || null,
  min_experience_years: r.MIN_EXPERIENCE_YEARS ?? null,
  education_req: r.EDUCATION_REQ || null,
  posted_on: r.POSTED_ON || null,
});

export const listPublicJobs = async (compc) => {
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(`${PUBLIC_JOB_SQL} ORDER BY p.PUBLISHED_AT DESC, j.JOB_ID DESC`, { c: compc }, OUT);
    return (r.rows || []).map(publicJob);
  } finally {
    await c?.close();
  }
};

/** { job (public fields), brnch } for an open, published job of this company — else null. */
export const getPublicJob = async (compc, jobId) => {
  const id = Number.parseInt(jobId, 10);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(`${PUBLIC_JOB_SQL} AND j.JOB_ID = :j`, { c: compc, j: id }, OUT);
    const row = r.rows?.[0];
    return row ? { job: publicJob(row), brnch: row.BRNCH ?? null } : null;
  } finally {
    await c?.close();
  }
};

// ------------------------------------------------------------------
// CV upload + extraction
// ------------------------------------------------------------------
const AI_DIR = fileURLToPath(new URL('../../../LMS-Backend/AI/', import.meta.url));
// The AI venv (the one cv_watcher runs from) has pymupdf/pytesseract; the
// LMS-Backend venv does not, so it is only a fallback.
export const pythonExe = (env = process.env, exists = fs.existsSync) => {
  if (env.CV_PYTHON) return env.CV_PYTHON;
  const venvs = [
    path.join(AI_DIR, '.venv', 'Scripts', 'python.exe'),
    path.join(AI_DIR, '..', '.venv', 'Scripts', 'python.exe'),
  ];
  return venvs.find((p) => exists(p)) ?? 'python';
};

/** Startup check: can the chosen Python read PDFs? Logs an error if not; never throws. */
export const checkCvPython = () => new Promise((resolve) => {
  const exe = pythonExe();
  execFile(exe, ['-c', 'import pymupdf'], { cwd: AI_DIR, timeout: 30000, windowsHide: true }, (err, _out, stderr) => {
    if (err) {
      const missing = String(stderr || '').match(/No module named '([^']+)'/)?.[1];
      const why = missing ? `Python module '${missing}' is missing` : `Python could not be started (${err.message})`;
      logger.error({ python: exe, missing: missing ?? null },
        `[CAREERS] CV reading will fail: ${why} (python: ${exe}). Set CV_PYTHON or install the AI requirements in that venv.`);
    } else {
      logger.info({ python: exe }, '[CAREERS] CV reader Python OK');
    }
    resolve(!err);
  });
});

/** Temp folder for not-yet-submitted portal CVs. Deliberately NOT under
 *  RECRUITMENT_CVS, so the bulk cv_watcher never picks these up. */
const uploadDir = async (compc) => {
  let c;
  try {
    c = await getDirectConnection();
    const parts = await rec.companyBranchParts(c, compc, null);
    return path.join(DOCS_BASE, 'EMP_DOCS', ...parts, 'PORTAL_UPLOADS');
  } finally {
    await c?.close();
  }
};

const sweepOldUploads = (dir) => {
  try {
    const cutoff = Date.now() - UPLOAD_TTL_MS;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { force: true });
    }
  } catch { /* best effort */ }
};

/** Saves the CV under a random token; returns { token, abs_path }. */
export const saveUpload = async (compc, buffer, ext) => {
  const dir = await uploadDir(compc);
  fs.mkdirSync(dir, { recursive: true });
  sweepOldUploads(dir);
  const token = crypto.randomUUID();
  const absPath = path.join(dir, `${token}.${ext}`);
  fs.writeFileSync(absPath, buffer);
  return { token, abs_path: absPath };
};

/** Absolute path of a saved upload for this company, or null if unknown/expired. */
export const findUpload = async (compc, token) => {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const dir = await uploadDir(compc);
  for (const ext of CV_EXTS) {
    const p = path.join(dir, `${token}.${ext}`);
    if (fs.existsSync(p) && Date.now() - fs.statSync(p).mtimeMs < UPLOAD_TTL_MS) return p;
  }
  return null;
};

const runPythonExtract = (absPath) => new Promise((resolve) => {
  execFile(pythonExe(), ['extract_cli.py', absPath],
    { cwd: AI_DIR, timeout: 120000, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
    (err, stdout) => {
      const line = String(stdout || '').trim().split(/\r?\n/).pop();
      try {
        return resolve(JSON.parse(line));
      } catch {
        resolve({ ok: false, text: '', method: 'error', error: err?.message || 'Extractor produced no output' });
      }
    });
});

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out after ${ms / 1000}s`)), ms))]);

const clip = (v, n) => (v === null || v === undefined ? '' : String(v).trim().slice(0, n));

/** "Jan 2020 - Present" → ["Jan 2020", "Present"]; anything else → [duration, ""]. */
const splitDuration = (d) => {
  const m = clip(d, 100).split(/\s+(?:-|–|—|to)\s+/i);
  return m.length === 2 ? m : [clip(d, 100), ''];
};

/** Regex-only fallback so the form still gets email/phone when the LLM is unavailable. */
export const basicProfileFromText = (text) => {
  const email = (String(text).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [''])[0];
  const phone = (String(text).match(/\+?\d[\d\s-]{8,14}\d/) || [''])[0].replace(/\s+/g, ' ');
  return { name: '', email, mobile: phone, location: '', summary: '', skills: [], education: [], experience: [] };
};

/** Maps extractMetrics' metrics into the portal form's field names. */
export const profileFromMetrics = (m) => {
  const ci = m?.contact_info || {};
  const exp = Array.isArray(m?.experience) ? m.experience : [];
  return {
    name: clip(ci.name, 200),
    email: clip(ci.email, 200),
    mobile: clip(ci.phone, 30),
    location: clip(ci.location, 200),
    preferred_job_title: clip(m?.preferred_job_title, 200),
    summary: clip(m?.profile_summary, 4000),
    current_designation: clip(exp[0]?.role, 200),
    current_company: clip(exp[0]?.company, 200),
    skills: (Array.isArray(m?.skills) ? m.skills : []).map((s) => clip(s, 100)).filter(Boolean).slice(0, 40),
    education: (Array.isArray(m?.education) ? m.education : []).slice(0, 10).map((e) => ({
      level: '', degree: clip(e?.degree, 300), institution: clip(e?.institution, 300),
      year: clip(e?.graduation_year, 20), grade: '',
    })),
    experience: exp.slice(0, 15).map((e) => {
      const [start, end] = splitDuration(e?.duration);
      return {
        organization: clip(e?.company, 300), designation: clip(e?.role, 200),
        start_date: start, end_date: end, reason_for_leaving: '',
      };
    }),
  };
};

/**
 * Text (Python, OCR fallback) → fields (LLM). Never throws: returns
 * { status: 'ok'|'partial'|'failed'|'unsupported', message, profile }.
 */
export const extractCv = async (absPath) => {
  const x = await runPythonExtract(absPath);
  if (x.method === 'unsupported') {
    return { status: 'unsupported', message: 'We could not read text from this file type. Please fill in your details below.', profile: null };
  }
  if (!x.ok || !String(x.text || '').trim()) {
    logger.warn({ err: x.error, python: pythonExe() }, '[CAREERS] CV text extraction failed');
    return { status: 'failed', message: 'We could not read your CV automatically. Please fill in your details below.', profile: null };
  }
  try {
    const { assessment } = await withTimeout(extractMetrics(x.text, x.detected_job_title), 90000);
    return { status: 'ok', message: 'Details extracted from your CV. Please review and correct them.', profile: profileFromMetrics(assessment?.metrics) };
  } catch (e) {
    logger.warn({ err: e.message }, '[CAREERS] CV field extraction failed; regex fallback');
    return { status: 'partial', message: 'Only some details could be read from your CV. Please complete the rest.', profile: basicProfileFromText(x.text) };
  }
};

// ------------------------------------------------------------------
// Submission
// ------------------------------------------------------------------

// Serialises submissions per company+email, and per job+CNIC and job+mobile, in this
// process, so a double click cannot create two candidate profiles or applications. (Applications are also unique in the DB.)
// shortcut: in-process only; if the API ever runs as several processes, move this to a DB lock.
const locks = new Map();
const withLock = async (key, fn) => {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  const tail = prev.then(() => mine);
  locks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === tail) locks.delete(key);
  }
};

// ── One application per person per job ──

/** What identifies a person: CNIC (exactly 13 digits), mobile (last 10 digits), email. Unusable values are null. */
export const identityKeys = ({ cnic, mobile, email }) => {
  const c = rec.digitsOnly(cnic);
  return {
    cnic: c.length === 13 ? c : null,
    mobile: rec.mobileKey(mobile),
    email: String(email ?? '').trim().toLowerCase() || null,
  };
};

/** Which key ('cnic' | 'mobile' | 'email') the person shares with one of these people, or null. */
export const matchedIdentity = (person, others) => {
  const mine = identityKeys(person);
  const theirs = others.map(identityKeys);
  return ['cnic', 'mobile', 'email'].find((k) => mine[k] && theirs.some((t) => t[k] === mine[k])) ?? null;
};

/** Everyone who already applied to the job: as on the application, on the form and on the candidate profile now. */
const jobApplicants = async (jobId) => {
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(
      `SELECT a.EMAIL, a.MOBILE, d.EMAIL AS CAND_EMAIL, d.MOBILE AS CAND_MOBILE,
              JSON_VALUE(f.FORM_DATA, '$.cnic') AS CNIC,
              JSON_VALUE(f.FORM_DATA, '$.email') AS FORM_EMAIL,
              JSON_VALUE(f.FORM_DATA, '$.mobile') AS FORM_MOBILE
       FROM RECRUITMENT_APPLICATIONS a
       LEFT JOIN RECRUITMENT_CANDIDATES d ON d.CANDIDATE_ID = a.CANDIDATE_ID
       LEFT JOIN RECRUITMENT_APP_FORMS f ON f.APP_ID = a.APP_ID
       WHERE a.JOB_ID = :j`,
      { j: jobId }, { ...OUT, fetchArraySize: 1000 });
    return (r.rows || []).flatMap((x) => [
      { cnic: x.CNIC, mobile: x.FORM_MOBILE, email: x.FORM_EMAIL },
      { mobile: x.MOBILE, email: x.EMAIL },
      { mobile: x.CAND_MOBILE, email: x.CAND_EMAIL },
    ]);
  } finally {
    await c?.close();
  }
};

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';

/** Profile fields for the shared candidate tables, from the submitted form. */
const candidateData = (f, job) => ({
  candidate_name: f.name,
  email: f.email,
  mobile: f.mobile,
  location: f.city || f.current_address || null,
  preferred_job_title: f.current_designation || job.job_title,
  profile_summary: f.summary || null,
  education: (f.education || []).map((e) => ({
    institution: e.institution, degree: [e.level, e.degree].filter(Boolean).join(' — '), graduation_year: e.year,
  })),
  experience: (f.experience || []).map((e) => ({
    company: e.organization, role: e.designation,
    duration: [e.start_date, e.end_date].filter(Boolean).join(' - ') || null,
    description: e.reason_for_leaving ? `Reason for leaving: ${e.reason_for_leaving}` : null,
  })),
  skills: f.skills || [],
});

/**
 * Existing candidate (matched by email/mobile within the company): keep what
 * HR already has, only fill fields that are empty. An anonymous form must not
 * overwrite a profile; the full submission is still on the application's form.
 */
const fillBlanks = async (candidateId, data) => {
  const cur = await rec.getCandidate(candidateId);
  if (!cur) return;
  const patch = {};
  for (const k of ['candidate_name', 'email', 'mobile', 'location', 'preferred_job_title', 'profile_summary']) {
    if (isBlank(cur[k]) && !isBlank(data[k])) patch[k] = data[k];
  }
  for (const k of ['education', 'experience', 'skills']) {
    if (!(cur[k] || []).length && (data[k] || []).length) patch[k] = data[k];
  }
  if (Object.keys(patch).length) {
    const r = await rec.updateCandidate(candidateId, patch);
    if (r.status === 'error') logger.warn(`[CAREERS] fill-blanks for candidate ${candidateId} skipped: ${r.message}`);
  }
};

const err = (code, message) => ({ status: 'error', code, message });

/**
 * Validated form → candidate (create or reuse) → CV on profile → PENDING
 * application with the portal source → form row → background AI scoring.
 */
export const submitApplication = async ({ portal, jobId, uploadToken, cvFileName, form, photo, ip }) => {
  const found = await getPublicJob(portal.compc, jobId);
  if (!found) return err(404, 'This position is no longer open for applications.');
  const { job, brnch } = found;

  const cvPath = await findUpload(portal.compc, uploadToken);
  if (!cvPath) return err(400, 'Your CV upload has expired or was not found. Please upload your CV again.');

  const keys = identityKeys(form);
  const jobLock = (key, fn) => (keys[key] ? withLock(`${portal.compc}|${job.job_id}|${key}|${keys[key]}`, fn) : fn());

  // Always taken in this order (email, CNIC, mobile), so two submits can never wait on each other.
  return withLock(`${portal.compc}|${keys.email}`, () => jobLock('cnic', () => jobLock('mobile', async () => {
    const matched = matchedIdentity(form, await jobApplicants(job.job_id));
    if (matched) {
      logger.warn({ job_id: job.job_id, matched }, '[CAREERS] duplicate application blocked (409)');
      return err(409, 'You have already applied for this position.');
    }

    const data = candidateData(form, job);

    const created = await rec.createCandidate(data, portal.compc, brnch);
    let candidateId;
    if (created.status === 'success') candidateId = created.candidate_id;
    else if (created.status === 'duplicate') {
      candidateId = created.candidate_id;
      const prior = await rec.getCandidate(candidateId);
      if ((prior?.applications || []).some((a) => Number(a.job_id) === job.job_id)) {
        return err(409, 'You have already applied for this position.');
      }
      await fillBlanks(candidateId, data);
    } else return err(500, 'Your application could not be saved. Please try again.');

    const app = await rec.createApplicationForCandidate(candidateId, job.job_id, sourceLabel(portal));
    if (app.status !== 'success') {
      if (/ORA-00001/.test(app.message || '')) return err(409, 'You have already applied for this position.');
      logger.error(`[CAREERS] application insert failed: ${app.message}`);
      return err(500, 'Your application could not be saved. Please try again.');
    }
    if (!app.created) return err(409, 'You have already applied for this position.');
    const appId = app.application_id;

    // CV → the candidate's permanent resume slot (same place HR uploads go).
    const ext = path.extname(cvPath).slice(1).toLowerCase();
    const target = await rec.candidateCvTarget(candidateId, ext);
    fs.mkdirSync(target.abs_dir, { recursive: true });
    fs.copyFileSync(cvPath, target.abs_path);
    fs.rmSync(cvPath, { force: true });
    const shownName = clip(path.basename(cvFileName || ''), 200).replace(/[^\w .()-]+/g, '_') || `CV.${ext}`;
    await rec.setCandidateCv(candidateId, shownName, target.rel_path);

    let photoRel = null;
    if (photo) {
      const photoAbs = path.join(target.abs_dir, `cand_${candidateId}_photo.${photo.ext}`);
      fs.writeFileSync(photoAbs, photo.buffer);
      photoRel = path.relative(DOCS_BASE, photoAbs);
    }

    let c;
    try {
      c = await getDirectConnection();
      await c.execute(
        `INSERT INTO RECRUITMENT_APP_FORMS (APP_ID, FORM_DATA, PHOTO_PATH, SUBMITTED_IP, CREATED_AT)
         VALUES (:a, :f, :p, :ip, SYSDATE)`,
        {
          a: appId,
          f: { val: JSON.stringify({ ...form, job_title: job.job_title, company: portal.display_name }), type: oracledb.CLOB },
          p: photoRel,
          ip: clip(ip, 64) || null,
        },
        { autoCommit: true });
    } catch (e) {
      // The application itself is in the pipeline; HR still has profile + CV.
      logger.error({ err: e.message }, `[CAREERS] form save failed for application ${appId}`);
    } finally {
      await c?.close();
    }

    rec.evaluateApplication(appId, candidateId, job.job_id)
      .catch((e) => logger.error({ err: e }, `[CAREERS] background evaluation failed for app ${appId}`));

    return {
      status: 'success',
      application_id: appId,
      reference: `APP-${String(appId).padStart(6, '0')}`,
      job_title: job.job_title,
      company: portal.display_name,
    };
  })));
};

// ------------------------------------------------------------------
// HR side (called behind requireHrAdmin)
// ------------------------------------------------------------------
export const getPortalConfig = async (compc) => {
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(`${PORTAL_SQL} WHERE p.COMPC = :c`, { c: compc }, OUT);
    if (r.rows?.[0]) return portalRow(r.rows[0]);
    const u = await c.execute(`SELECT UNIT_NAME FROM UNIT_MST WHERE TO_CHAR(UNIT_ID) = TO_CHAR(:c)`, { c: compc }, OUT);
    return {
      compc: Number(compc), slug: '', enabled: false,
      display_name: u.rows?.[0]?.UNIT_NAME ? String(u.rows[0].UNIT_NAME).trim() : null,
      careers_url: null, portal_url: null, source_label: null,
    };
  } finally {
    await c?.close();
  }
};

export const savePortalConfig = async (compc, d, by) => {
  let c;
  try {
    c = await getDirectConnection();
    const taken = await c.execute(
      `SELECT COMPC FROM RECRUITMENT_PORTAL_CONFIG WHERE SLUG = :s AND COMPC != :c`, { s: d.slug, c: compc }, OUT);
    if (taken.rows?.length) return err(409, `The portal identifier "${d.slug}" is already used by another company.`);
    await c.execute(
      `MERGE INTO RECRUITMENT_PORTAL_CONFIG t USING (SELECT :c AS COMPC FROM DUAL) s ON (t.COMPC = s.COMPC)
       WHEN MATCHED THEN UPDATE SET SLUG = :slug, ENABLED = :en, DISPLAY_NAME = :dn, CAREERS_URL = :cu,
            PORTAL_URL = :pu, SOURCE_LABEL = :sl, UPDATED_BY = :actor, UPDATED_AT = SYSDATE
       WHEN NOT MATCHED THEN INSERT (COMPC, SLUG, ENABLED, DISPLAY_NAME, CAREERS_URL, PORTAL_URL, SOURCE_LABEL, UPDATED_BY, UPDATED_AT)
            VALUES (:c, :slug, :en, :dn, :cu, :pu, :sl, :actor, SYSDATE)`,
      {
        c: compc, slug: d.slug, en: d.enabled ? 'Y' : 'N', dn: d.display_name || null,
        cu: d.careers_url || null, pu: d.portal_url || null, sl: d.source_label || null, actor: clip(by, 50) || null,
      },
      { autoCommit: true });
    return { status: 'success', config: await getPortalConfig(compc) };
  } finally {
    await c?.close();
  }
};

/** Set of job ids currently published. Empty if the portal tables are not installed. */
export const publishedJobIds = async () => {
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(`SELECT JOB_ID FROM RECRUITMENT_PORTAL_JOBS`, {}, OUT);
    return new Set((r.rows || []).map((x) => Number(x.JOB_ID)));
  } catch (e) {
    if (!/ORA-00942/.test(e.message)) throw e;
    return new Set();
  } finally {
    await c?.close();
  }
};

export const setJobPublished = async (jobId, published, by) => {
  let c;
  try {
    c = await getDirectConnection();
    if (published) {
      await c.execute(
        `MERGE INTO RECRUITMENT_PORTAL_JOBS t USING (SELECT :j AS JOB_ID FROM DUAL) s ON (t.JOB_ID = s.JOB_ID)
         WHEN NOT MATCHED THEN INSERT (JOB_ID, PUBLISHED_BY, PUBLISHED_AT) VALUES (:j, :actor, SYSDATE)`,
        { j: jobId, actor: clip(by, 50) || null }, { autoCommit: true });
    } else {
      await c.execute(`DELETE FROM RECRUITMENT_PORTAL_JOBS WHERE JOB_ID = :j`, { j: jobId }, { autoCommit: true });
    }
    return { status: 'success', published: !!published };
  } finally {
    await c?.close();
  }
};

/** Set of application ids that have a portal form. Empty if the table is not installed. */
// shortcut: reads every form id; fine for thousands of portal applications, page it if it grows past that.
export const formAppIds = async () => {
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(`SELECT APP_ID FROM RECRUITMENT_APP_FORMS`, {}, OUT);
    return new Set((r.rows || []).map((x) => Number(x.APP_ID)));
  } catch (e) {
    if (!/ORA-00942/.test(e.message)) throw e;
    return new Set();
  } finally {
    await c?.close();
  }
};

/** { form, photo_path, submitted_at, compc } for an application, or null. */
export const getApplicationForm = async (appId) => {
  let c;
  try {
    c = await getDirectConnection();
    const r = await c.execute(
      `SELECT f.FORM_DATA, f.PHOTO_PATH, TO_CHAR(f.CREATED_AT, 'YYYY-MM-DD HH24:MI') AS SUBMITTED_AT, j.COMPC
       FROM RECRUITMENT_APP_FORMS f
       JOIN RECRUITMENT_APPLICATIONS a ON a.APP_ID = f.APP_ID
       JOIN RECRUITMENT_JOBS j ON j.JOB_ID = a.JOB_ID
       WHERE f.APP_ID = :a`,
      { a: appId }, { ...OUT, fetchInfo: { FORM_DATA: { type: oracledb.STRING } } });
    const row = r.rows?.[0];
    if (!row) return null;
    let form = {};
    try { form = JSON.parse(row.FORM_DATA || '{}'); } catch { /* keep empty */ }
    return { form, photo_path: row.PHOTO_PATH || null, submitted_at: row.SUBMITTED_AT, compc: row.COMPC };
  } catch (e) {
    if (/ORA-00942/.test(e.message)) return null;
    throw e;
  } finally {
    await c?.close();
  }
};
