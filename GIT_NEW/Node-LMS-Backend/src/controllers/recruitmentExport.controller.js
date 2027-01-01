import fs from 'fs';

import { RBAC_ENABLED } from '../config/tenant.js';
import { getDirectConnection } from '../config/database.js';
import { sessionTokenFrom } from '../middlewares/hrAdmin.middleware.js';
import { clientIp } from '../middlewares/rateLimit.middleware.js';
import { NO_ACCESS } from '../middlewares/permission.middleware.js';
import { usridForCard } from '../services/access.service.js';
import { resolveFilterLists } from '../services/adminRights.service.js';
import { verifyEmployeeToken } from '../services/employeeSession.service.js';
import { getJobScope } from '../services/recruitment.service.js';
import * as exporter from '../services/recruitmentExport.service.js';
import { superAdminIds } from '../services/superAdmin.service.js';

/**
 * Who may export: the export right (PRINT) on HW.HW_HR_ADMIN, or a full admin;
 * without RBAC only SUPER_ADMIN_USRIDS. Runs after requireHrAdmin, which has
 * matched the token to admin_card_no and, with RBAC, left res.locals.access.
 * res.locals.exporter = { usrid, full, can(compc) }.
 */
export const requireExportRight = async (req, res, next) => {
  try {
    const session = verifyEmployeeToken(sessionTokenFrom(req));
    if (!session) {
      return res.status(401).json({ detail: { code: 'SESSION_REQUIRED', message: 'Sign in again to continue' } });
    }
    if (RBAC_ENABLED) {
      const { access } = res.locals;
      if (!access?.can('HW', 'HW_HR_ADMIN', 'export')) return res.status(403).json({ detail: NO_ACCESS });
      res.locals.exporter = {
        usrid: access.usrid, full: access.full,
        can: (compc) => access.can('HW', 'HW_HR_ADMIN', 'export', compc),
      };
      return next();
    }
    let usrid;
    const c = await getDirectConnection();
    try {
      usrid = await usridForCard(c, session.card_no);
    } finally {
      await c.close();
    }
    if (!usrid || !superAdminIds().includes(usrid)) return res.status(403).json({ detail: NO_ACCESS });
    res.locals.exporter = { usrid, full: true, can: () => true };
    next();
  } catch (err) {
    next(err);
  }
};

export const start = async (req, res, next) => {
  try {
    const { params: { job_id: jobId }, body } = res.locals.validated;
    const { exporter: who } = res.locals;
    const scope = await getJobScope(jobId);
    const { finalCompanies, finalBranches } = await resolveFilterLists(req.query.admin_card_no, req.query.compc, req.query.brnch);
    if (!scope || (finalCompanies.length && scope.compc && !finalCompanies.includes(String(scope.compc)))) {
      return res.status(404).json({ detail: 'Job not found' });
    }
    if (!who.can(scope.compc)) return res.status(403).json({ detail: NO_ACCESS });

    const r = await exporter.startExport({
      jobId, companies: finalCompanies, branches: finalBranches, actor: who.usrid, ip: clientIp(req),
      filter: { status: body.status || null, recommendation: body.recommendation || null },
    });
    if (r.status === 'error') return res.status(r.code).json({ detail: r.message });
    res.status(202).json(shown(r.export, who));
  } catch (err) {
    next(err);
  }
};

const isMine = (e, who) => who.full || e.owner === who.usrid;
const shown = (e, who) => ({ ...exporter.publicExport(e), can_download: isMine(e, who) });

/** The export, if this user may see its company; else 404 is sent. */
const exportOr404 = (req, res) => {
  const e = exporter.getExport(req.params.export_id);
  if (e && res.locals.exporter.can(e.compc)) return e;
  res.status(404).json({ detail: 'This export was not found or has expired. Start a new one.' });
  return null;
};

export const status = (req, res) => {
  const e = exportOr404(req, res);
  if (e) res.json(shown(e, res.locals.exporter));
};

export const file = async (req, res, next) => {
  try {
    const who = res.locals.exporter;
    const e = exportOr404(req, res);
    if (!e) return;
    if (!isMine(e, who)) return res.status(403).json({ detail: 'Only the person who started this export can download it' });
    const zip = exporter.exportZipPath(e);
    if (e.status !== 'ready' || !fs.existsSync(zip)) return res.status(409).json({ detail: 'This export is not ready' });
    await exporter.auditDownload(e, who.usrid, clientIp(req), req.headers.range); // no history row, no file
    res.setHeader('Cache-Control', 'no-store');
    // res.download also answers Range requests, so an interrupted download can resume.
    res.download(zip, e.file_name, { cacheControl: false }, (err) => { if (err && !res.headersSent) next(err); });
  } catch (err) {
    next(err);
  }
};
