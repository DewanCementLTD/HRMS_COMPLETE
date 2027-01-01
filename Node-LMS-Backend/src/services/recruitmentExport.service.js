import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';

import { getDirectConnection } from '../config/database.js';
import { initCap } from '../utils/initCap.js';
import { logger } from '../utils/logger.js';
import { DOCS_BASE, DOCS_ROOT } from './documents.service.js';
import { auditStandalone } from './rbacAdmin.service.js';
import { getApplicationForm } from './careersPortal.service.js';
import { companyBranchParts, getJobScope, rankJobApplicants } from './recruitment.service.js';
import { buildEvaluationPdf, buildFormPdf, formSections } from './recruitmentPdf.service.js';

/**
 * "Download all" for a job: one ZIP with Applicants.csv and a folder per
 * applicant (Form.pdf, AI_Evaluation.pdf, CV, Photo), built in the background.
 *
 * Files live in EMP_DOCS/<company>/RECRUITMENT_EXPORTS:
 *   <export_id>_work/  while it is built, <export_id>.zip + <export_id>.json when ready.
 * The .json is the export's record, so a restart keeps finished exports.
 */

const DIR_NAME = 'RECRUITMENT_EXPORTS';
const KEEP_MS = 24 * 60 * 60 * 1000;
const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

// ── Names and CSV (pure) ─────────────────────────────────────────────

/** ASCII letters, digits and "_" only, at most 40 characters. */
export const asciiName = (name, fallback = 'Unnamed') =>
  String(name ?? '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_')
    .slice(0, 41).replace(/^_+/, '').slice(0, 40).replace(/_+$/, '') || fallback;

/** One CSV cell: formula-safe and quoted when needed. */
export const csvCell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^\s*[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (lines) => `\uFEFF${initCap(lines.map((l) => l.map(csvCell).join(',')).join('\r\n'))}\r\n`;

/** Same filter as the dialog: everything, one status, or one AI recommendation ("NONE" = not evaluated). */
export const applyFilter = (applicants, { status = null, recommendation = null } = {}) =>
  applicants.filter((a) => (!status || a.status === status)
    && (!recommendation || (recommendation === 'NONE' ? a.evaluation_id == null : a.recommendation === recommendation)));

const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

const DECLARATIONS = 'Declarations';
/** Every form field as [label, value], always the same labels in the same order. */
const formColumns = (form) => {
  const { fields, tables } = formSections(form);
  const yesNo = (v) => (v === undefined || v === null ? '' : v ? 'Yes' : 'No');
  return [
    ...fields,
    ...tables.flatMap((t) => (t.title === DECLARATIONS
      ? t.body.map(([question, answer, details]) => [question, [answer === '-' ? '' : answer, details].filter(Boolean).join(': ')])
      : [[t.title, t.body.map((r) => r.filter(Boolean).join(' | ')).join('; ')]])),
    ['Declaration accepted', yesNo(form.declaration_accepted)],
    ['Company', form.company],
    ['Source', form.source_channel],
  ];
};

const CSV_HEAD = [
  'Rank', 'Folder', 'Applied date', 'Status', 'HR notes',
  'AI overall', 'AI compatibility', 'AI technical', 'AI experience', 'AI recommendation', 'AI summary',
  ...formColumns({}).map(([label]) => label), 'Notes',
];

// ── Exports in progress and finished ─────────────────────────────────
const exportsById = new Map();

export const publicExport = (e) => ({
  export_id: e.export_id, job_id: e.job_id, status: e.status, done: e.done, total: e.total,
  size: e.size ?? null, file_name: e.file_name, filter: e.filter,
});

export const getExport = (id) => exportsById.get(String(id)) ?? null;
export const exportZipPath = (e) => path.join(e.dir, `${e.export_id}.zip`);

const runningFor = (jobId) => [...exportsById.values()].find((e) => e.job_id === jobId && e.status === 'running');

const audit = (e, actor, ip, type, more = {}) => auditStandalone({
  table: 'RECRUITMENT_EXPORT', actor, target: e.job_id, type, ip,
  newValue: { job_id: e.job_id, filter: e.filter, count: e.total, ...more },
});
export const auditDownload = (e, actor, ip, range) => audit(e, actor, ip, 'EXPORT_DOWNLOAD', range ? { range } : {});

const exportDir = async (compc) => {
  const c = await getDirectConnection();
  try {
    return path.join(DOCS_ROOT, ...(await companyBranchParts(c, compc, null)), DIR_NAME);
  } finally {
    await c.close();
  }
};

/** Start an export, or return the one already running for this job. */
export const startExport = async ({ jobId, companies, branches, filter, actor, ip }) => {
  const busy = runningFor(jobId);
  if (busy) return { status: 'success', export: busy };

  const ranked = await rankJobApplicants(jobId, 0, companies, branches);
  if (ranked.status === 'error') return { status: 'error', code: 404, message: 'Job not found' };
  const applicants = applyFilter(ranked.candidates, filter);
  if (!applicants.length) return { status: 'error', code: 404, message: 'No applicants match this filter' };
  const scope = await getJobScope(jobId);
  const dir = await exportDir(scope?.compc);

  // Checked again: another request may have started one during the reads above.
  const raced = runningFor(jobId);
  if (raced) return { status: 'success', export: raced };
  const e = {
    export_id: crypto.randomUUID(), job_id: jobId, compc: scope?.compc ?? null, owner: actor, filter, dir,
    status: 'running', done: 0, total: applicants.length,
    file_name: `${asciiName(ranked.job_title, 'Job')}_${new Date().toLocaleDateString('en-CA')}.zip`,
  };
  exportsById.set(e.export_id, e);
  try {
    await audit(e, actor, ip, 'EXPORT_START');
  } catch (err) {
    exportsById.delete(e.export_id); // no history row, no export
    throw err;
  }
  e.finished = build(e, applicants, ranked.job_title); // not awaited by the caller; never rejects
  return { status: 'success', export: e };
};

/** app_id -> { notes, cv } for a job. */
const jobExtras = async (jobId) => {
  const c = await getDirectConnection();
  try {
    const r = await c.execute(
      `SELECT a.APP_ID, a.NOTES, c.CV_FILE_PATH
         FROM RECRUITMENT_APPLICATIONS a LEFT JOIN RECRUITMENT_CANDIDATES c ON c.CANDIDATE_ID = a.CANDIDATE_ID
        WHERE a.JOB_ID = :j`, { j: jobId }, { outFormat: 4002 });
    return new Map((r.rows ?? []).map((x) => [Number(x.APP_ID), { notes: x.NOTES, cv: x.CV_FILE_PATH }]));
  } finally {
    await c.close();
  }
};

/** Writes one applicant's folder and returns their CSV line. */
const writeApplicant = async (work, a, rank, extra, jobTitle) => {
  const folder = `${String(rank).padStart(3, '0')}_${asciiName(a.candidate_name)}`;
  const dir = path.join(work, folder);
  await fs.promises.mkdir(dir);
  const notes = [];

  // Copies a stored file in; a file that is not there becomes a note. Other errors (disk full) stop the export.
  const copyIn = async (stored, name) => {
    const src = path.isAbsolute(stored) ? stored : path.join(DOCS_BASE, stored);
    const ext = path.extname(src).toLowerCase();
    const dest = path.join(dir, `${name}${/^\.[a-z0-9]{1,5}$/.test(ext) ? ext : ''}`);
    try {
      await fs.promises.copyFile(src, dest);
      return dest;
    } catch (err) {
      if (!['ENOENT', 'ENOTDIR', 'EISDIR', 'EPERM', 'EACCES'].includes(err.code)) throw err;
      notes.push(`${name} file missing or unreadable`);
      return null;
    }
  };
  const pdf = async (name, make) => {
    let bytes;
    try {
      bytes = await make();
    } catch (err) {
      logger.warn(`[EXPORT] ${name} failed for application ${a.app_id}: ${err?.message ?? err}`);
      notes.push(`${name} could not be created`);
      return;
    }
    await fs.promises.writeFile(path.join(dir, name), bytes);
  };

  if (extra.cv) await copyIn(extra.cv, 'CV');
  else notes.push('No CV on record');

  const record = await getApplicationForm(a.app_id);
  if (!record) notes.push('No form on record');
  const photo = record?.photo_path ? await copyIn(record.photo_path, 'Photo') : null;
  await pdf('Form.pdf', async () => buildFormPdf({
    form: record?.form, photo: photo && await fs.promises.readFile(photo),
    submittedAt: record?.submitted_at, name: a.candidate_name,
  }));
  await pdf('AI_Evaluation.pdf', () => buildEvaluationPdf(a, jobTitle));

  const form = record?.form ?? { job_title: jobTitle, name: a.candidate_name, mobile: a.mobile, email: a.email };
  return [
    rank, folder, a.app_date, a.status, extra.notes,
    a.overall_score, a.compatibility, a.technical_match, a.experience_match,
    a.recommendation ?? (a.evaluation_id == null ? 'Not evaluated' : ''), oneLine(a.ai_note),
    ...formColumns(form).map(([, v]) => v), notes.join('; '),
  ];
};

/** Names go through a list file: over a thousand folders do not fit on a Windows command line. */
const zipFolder = async (work, zip) => {
  const list = `${work}.txt`;
  await fs.promises.writeFile(list, (await fs.promises.readdir(work)).join('\n'));
  try {
    await new Promise((resolve, reject) => {
      execFile(TAR, ['-a', '-c', '-f', zip, '-C', work, '-T', list], { windowsHide: true },
        (err, _out, stderr) => (err ? reject(new Error(`tar failed: ${String(stderr || err.message).slice(0, 300)}`)) : resolve()));
    });
  } finally {
    await fs.promises.rm(list, { force: true });
  }
};

const build = async (e, applicants, jobTitle) => {
  const work = path.join(e.dir, `${e.export_id}_work`);
  const started = Date.now();
  try {
    await fs.promises.mkdir(work, { recursive: true });
    const extras = await jobExtras(e.job_id);
    const lines = [CSV_HEAD];
    for (const a of applicants) {
      lines.push(await writeApplicant(work, a, e.done + 1, extras.get(a.app_id) ?? {}, jobTitle));
      e.done++;
    }
    await fs.promises.writeFile(path.join(work, 'Applicants.csv'), toCsv(lines));
    await zipFolder(work, exportZipPath(e));
    e.size = (await fs.promises.stat(exportZipPath(e))).size;
    e.expires_at = Date.now() + KEEP_MS;
    const { dir: _dir, finished: _finished, ...record } = e;
    await fs.promises.writeFile(path.join(e.dir, `${e.export_id}.json`), JSON.stringify({ ...record, status: 'ready' }));
    e.status = 'ready';
    logger.info(`[EXPORT] job ${e.job_id}: ${e.total} applicants, ${Math.round(e.size / 1048576)} MB in ${Math.round((Date.now() - started) / 1000)}s`);
  } catch (err) {
    logger.error({ err }, `[EXPORT] job ${e.job_id} failed after ${e.done}/${e.total}`);
    e.status = 'failed';
    e.expires_at = Date.now() + KEEP_MS;
    await fs.promises.rm(exportZipPath(e), { force: true }).catch(() => {});
  }
  await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 3 })
    .catch((err) => logger.error({ err }, `[EXPORT] work folder of job ${e.job_id} could not be deleted`));
};

// ── Cleanup ──────────────────────────────────────────────────────────

/** Every RECRUITMENT_EXPORTS folder: one per company, or the root's for a job without a company. */
const exportDirs = () => {
  if (!fs.existsSync(DOCS_ROOT)) return [];
  const companies = fs.readdirSync(DOCS_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  return ['', ...companies].map((c) => path.join(DOCS_ROOT, c, DIR_NAME)).filter((d) => fs.existsSync(d));
};

const readRecord = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
};

/**
 * Deletes expired exports and anything a stopped server left half built, and
 * takes finished ones back into memory after a restart.
 */
export const sweepExports = (now = Date.now()) => {
  for (const [id, e] of exportsById) if (e.status !== 'running' && e.expires_at <= now) exportsById.delete(id);
  for (const dir of exportDirs()) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      try {
        const id = f.slice(0, 36);
        if (exportsById.has(id)) continue;
        const record = readRecord(path.join(dir, `${id}.json`));
        if (record?.expires_at > now && fs.existsSync(path.join(dir, `${id}.zip`))) exportsById.set(id, { ...record, dir });
        else fs.rmSync(full, { recursive: true, force: true });
      } catch (err) {
        logger.warn(`[EXPORT] cleanup of ${f} failed, will be tried again: ${err.message}`);
      }
    }
  }
};

export const startExportCleanup = () => {
  const run = () => { try { sweepExports(); } catch (err) { logger.error({ err }, '[EXPORT] cleanup failed'); } };
  run();
  setInterval(run, 60 * 60 * 1000).unref();
};
