import fs from 'fs';
import path from 'path';
import multer from 'multer';
import * as portal from '../services/careersPortal.service.js';
import { getJobScope } from '../services/recruitment.service.js';
import { resolveFilterLists } from '../services/adminRights.service.js';
import { DOCS_BASE } from '../services/documents.service.js';
import { sniffImageType } from '../utils/imageUpload.js';
import { careersApplySchema, formIssues } from '../models/careers.schema.js';
import { logger } from '../utils/logger.js';
import { clientIp } from '../middlewares/rateLimit.middleware.js';

const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

const notFound = (res) => res.status(404).json({ detail: 'This careers portal is not available.' });

/** Resolves :slug to an enabled portal (404 otherwise) — the only way a company is chosen. */
const portalOr404 = async (req, res) => {
  const p = await portal.getPortalBySlug(req.params.slug);
  if (!p) notFound(res);
  return p;
};

const publicCompany = (p) => ({
  slug: p.slug, name: p.display_name, careers_url: p.careers_url,
  compc: p.compc, // only used for the public company-logo URL
});

// ------------------------------------------------------------------
// Multipart parsers (memory; size errors answered as readable JSON)
// ------------------------------------------------------------------
const multerJson = (mw) => (req, res, next) => mw(req, res, (e) => {
  if (!e) return next();
  const detail = e.code === 'LIMIT_FILE_SIZE' ? 'The file is too large.' : (e.message || 'Upload failed');
  return res.status(e.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ detail });
});

export const cvUpload = multerJson(multer({
  storage: multer.memoryStorage(), limits: { fileSize: portal.CV_MAX_BYTES, files: 1, fields: 5 },
}).single('file'));

export const applyUpload = multerJson(multer({
  storage: multer.memoryStorage(), limits: { fileSize: PHOTO_MAX_BYTES, files: 1, fields: 5, fieldSize: 256 * 1024 },
}).single('photo'));

// ------------------------------------------------------------------
// Public
// ------------------------------------------------------------------
export const listPortals = async (req, res, next) => {
  try {
    res.json({ companies: (await portal.listEnabledPortals()).map(publicCompany) });
  } catch (e) { next(e); }
};

export const getPortal = async (req, res, next) => {
  try {
    const p = await portalOr404(req, res);
    if (!p) return;
    res.json({ company: publicCompany(p), jobs: await portal.listPublicJobs(p.compc) });
  } catch (e) { next(e); }
};

export const getJob = async (req, res, next) => {
  try {
    const p = await portalOr404(req, res);
    if (!p) return;
    const found = await portal.getPublicJob(p.compc, req.params.job_id);
    if (!found) return res.status(404).json({ detail: 'This position is no longer open for applications.' });
    res.json({ company: publicCompany(p), job: found.job });
  } catch (e) { next(e); }
};

export const uploadCv = async (req, res, next) => {
  try {
    const p = await portalOr404(req, res);
    if (!p) return;
    const file = req.file;
    if (!file) return res.status(400).json({ detail: 'Please choose your CV file.' });
    const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
    if (!portal.CV_EXTS.includes(ext)) return res.status(415).json({ detail: 'Please upload a PDF, DOC or DOCX file.' });
    if (!portal.cvContentMatches(file.buffer, ext)) {
      return res.status(415).json({ detail: 'This file looks damaged or is not a real PDF/Word document.' });
    }
    const { token, abs_path } = await portal.saveUpload(p.compc, file.buffer, ext);
    const extraction = await portal.extractCv(abs_path);
    res.json({ upload_token: token, file_name: path.basename(file.originalname), ...extraction });
  } catch (e) { next(e); }
};

export const apply = async (req, res, next) => {
  try {
    const p = await portalOr404(req, res);
    if (!p) return;

    let body;
    try {
      body = JSON.parse(req.body?.data || '{}');
    } catch {
      return res.status(400).json({ detail: 'Invalid form data.' });
    }
    const parsed = careersApplySchema.safeParse(body);
    if (!parsed.success) {
      const out = formIssues(parsed.error.issues);
      // Field paths and rule codes only, never the values: they are the candidate's personal data.
      logger.warn({ fields: Object.keys(out.errors), codes: parsed.error.issues.map((i) => i.code) }, '[CAREERS] application rejected (422)');
      return res.status(422).json(out);
    }

    let photo = null;
    if (req.file) {
      const ext = sniffImageType(req.file.buffer);
      if (!ext) return res.status(415).json({ detail: 'The photo must be a JPEG or PNG image.' });
      photo = { buffer: req.file.buffer, ext };
    }

    const v = parsed.data;
    const r = await portal.submitApplication({
      portal: p, jobId: v.job_id, uploadToken: v.upload_token, cvFileName: v.cv_file_name,
      form: { ...v.form, cnic: v.form.cnic || null, source_channel: v.source || null },
      photo, ip: clientIp(req),
    });
    if (r.status === 'error') return res.status(r.code || 400).json({ detail: r.message });
    res.json(r);
  } catch (e) { next(e); }
};

// ------------------------------------------------------------------
// HR (mounted under /recruitment, behind requireHrAdmin)
// ------------------------------------------------------------------
const allowedCompanies = async (req) => {
  const { finalCompanies } = await resolveFilterLists(req.query.admin_card_no, req.query.compc, req.query.brnch);
  return finalCompanies.map(String);
};

const companyAllowed = async (req, compc) => {
  const allowed = await allowedCompanies(req);
  return !allowed.length || allowed.includes(String(compc));
};

export const getPortalConfig = async (req, res, next) => {
  try {
    const compc = Number.parseInt(req.query.compc, 10);
    if (!compc) return res.status(400).json({ detail: 'Select a company first.' });
    if (!(await companyAllowed(req, compc))) return res.status(403).json({ detail: 'Not allowed for this company.' });
    res.json(await portal.getPortalConfig(compc));
  } catch (e) {
    if (/ORA-00942/.test(e.message)) return res.status(503).json({ detail: 'Careers portal tables are not installed (run sql/2026-12-18_careers_portal.sql).' });
    next(e);
  }
};

export const savePortalConfig = async (req, res, next) => {
  try {
    const compc = Number.parseInt(req.query.compc, 10);
    if (!compc) return res.status(400).json({ detail: 'Select a company first.' });
    if (!(await companyAllowed(req, compc))) return res.status(403).json({ detail: 'Not allowed for this company.' });
    const r = await portal.savePortalConfig(compc, res.locals.validated.body, req.query.admin_card_no);
    if (r.status === 'error') return res.status(r.code || 400).json({ detail: r.message });
    res.json(r);
  } catch (e) { next(e); }
};

export const setJobPublished = async (req, res, next) => {
  try {
    const jobId = Number.parseInt(req.params.job_id, 10);
    const scope = await getJobScope(jobId);
    if (!scope) return res.status(404).json({ detail: 'Job not found' });
    if (scope.compc && !(await companyAllowed(req, scope.compc))) return res.status(404).json({ detail: 'Job not found' });
    res.json(await portal.setJobPublished(jobId, res.locals.validated.body.published, req.query.admin_card_no));
  } catch (e) { next(e); }
};

const formOr404 = async (req, res) => {
  const f = await portal.getApplicationForm(Number.parseInt(req.params.app_id, 10));
  if (!f || (f.compc && !(await companyAllowed(req, f.compc)))) {
    res.status(404).json({ detail: 'This application has no careers-portal form.' });
    return null;
  }
  return f;
};

export const getApplicationForm = async (req, res, next) => {
  try {
    const f = await formOr404(req, res);
    if (!f) return;
    res.json({ form: f.form, has_photo: !!f.photo_path, submitted_at: f.submitted_at });
  } catch (e) { next(e); }
};

export const getApplicationPhoto = async (req, res, next) => {
  try {
    const f = await formOr404(req, res);
    if (!f) return;
    const abs = f.photo_path && path.resolve(DOCS_BASE, f.photo_path);
    if (!abs || !abs.startsWith(path.resolve(DOCS_BASE)) || !fs.existsSync(abs)) {
      return res.status(404).json({ detail: 'No photo' });
    }
    res.sendFile(abs);
  } catch (e) { next(e); }
};
