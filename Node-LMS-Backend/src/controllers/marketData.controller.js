import fs from 'node:fs';
import { MARKET_DATA_ENABLED } from '../config/tenant.js';
import { getDirectConnection } from '../config/database.js';
import { verifyEmployeeToken } from '../services/employeeSession.service.js';
import { sessionTokenFrom } from '../middlewares/hrAdmin.middleware.js';
import { requirePermission, requireAnyPermission, NO_ACCESS } from '../middlewares/permission.middleware.js';
import { visitSubmitSchema, appVisitListSchema, placeNameSchema, masterFields } from '../models/marketData.schema.js';
import * as visits from '../services/marketVisit.service.js';
import * as web from '../services/marketWeb.service.js';
import { placeNameOrNull } from '../services/placeName.service.js';
import { logger } from '../utils/logger.js';

// Mobile error body: { code, message, detail: { code, message } } — the app
// reads `message`; `detail` keeps the shape the rest of the API uses.
const appError = (res, status, code, message, extra = {}) =>
  res.status(status).json({ code, message, detail: { code, message }, ...extra });

const fromResult = (res, out, okStatus = 200) =>
  out.error ? appError(res, out.error.status, out.error.code, out.error.message) : res.status(okStatus).json(out.result);

const firstIssue = (error) => {
  const i = error.issues[0];
  return `${i.path.join('.') || 'body'}: ${i.message}`;
};

/** Every /market route is a plain 404 unless the tenant turns the feature on. */
export const featureGate = (req, res, next) =>
  MARKET_DATA_ENABLED ? next() : res.status(404).json({ detail: 'Not found' });

/**
 * Mobile gate, on every request: a valid session token, an active employee,
 * and HR_EMP_MASTER.MARKET_ENTRY = 'Y'. The employee comes from the token only.
 * Switching the flag off stops the very next request.
 */
export const requireMarketEntry = async (req, res, next) => {
  const session = verifyEmployeeToken(sessionTokenFrom(req));
  if (!session) return appError(res, 401, 'SESSION_REQUIRED', 'Sign in again to continue');
  let connection;
  try {
    connection = await getDirectConnection();
    const emp = await visits.marketEmployeeForCard(connection, session.card_no);
    if (!emp || !emp.active || !emp.market_entry) {
      return appError(res, 403, 'MARKET_NO_ACCESS', 'Market data entry is not enabled for you. Please contact HR.');
    }
    res.locals.mdEmployee = emp;
    next();
  } catch (err) {
    next(err);
  } finally {
    await connection?.close();
  }
};

// ── Mobile ──

export const appForm = async (req, res, next) => {
  try { res.json(await visits.getFormLists(res.locals.mdEmployee)); } catch (err) { next(err); }
};

export const appSubmit = async (req, res, next) => {
  try {
    const parsed = visitSubmitSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      // Shop-level problem: name the shop so the app can open it.
      const [top, idx] = parsed.error.issues[0].path;
      const line = top === 'shops' ? req.body?.shops?.[idx]?.line_id : undefined;
      return appError(res, 422, 'INVALID', firstIssue(parsed.error),
        { issues: parsed.error.issues, ...(typeof line === 'string' ? { line_id: line } : {}) });
    }
    const out = await visits.submitVisit(res.locals.mdEmployee, parsed.data);
    if (out.error) return fromResult(res, out);
    res.status(out.created ? 201 : 200).json(out.result);
  } catch (err) { next(err); }
};

export const appPhoto = async (req, res, next) => {
  try {
    const ref = String(req.params.client_ref ?? '').slice(0, 64);
    const line = String(req.params.line_id ?? '').slice(0, 64);
    fromResult(res, await visits.saveShopPhoto(res.locals.mdEmployee, ref, line, req.file.imageExt, req.file.buffer));
  } catch (err) { next(err); }
};

export const appVisits = async (req, res, next) => {
  try {
    const parsed = appVisitListSchema.safeParse(req.query ?? {});
    if (!parsed.success) return appError(res, 422, 'INVALID', firstIssue(parsed.error));
    res.json(await visits.listOwnVisits(res.locals.mdEmployee, parsed.data.page, parsed.data.limit));
  } catch (err) { next(err); }
};

export const appVisit = async (req, res, next) => {
  try {
    const id = Number(req.params.visit_id);
    if (!Number.isInteger(id) || id < 1) return appError(res, 422, 'INVALID', 'visit_id must be a number');
    const d = await visits.getOwnVisit(res.locals.mdEmployee, id);
    return d ? res.json(d) : appError(res, 404, 'NOT_FOUND', 'Visit not found');
  } catch (err) { next(err); }
};

export const appPlaceName = async (req, res, next) => {
  try {
    const parsed = placeNameSchema.safeParse(req.query ?? {});
    if (!parsed.success) return appError(res, 422, 'INVALID', firstIssue(parsed.error));
    res.json({ place_name: await placeNameOrNull(parsed.data.lat, parsed.data.lng) });
  } catch (err) { next(err); }
};

// ── Web ──

const wantsExport = (req) => ['1', 'true'].includes(String(req.query?.export ?? ''));

/** RBAC gate for a report screen: `export` right when ?export=1, else `view`. */
export const reportGate = (modul) => (req, res, next) => {
  res.locals.mdScreen = modul;
  res.locals.mdAction = wantsExport(req) ? 'export' : 'view';
  return requirePermission('MD', modul, res.locals.mdAction)(req, res, next);
};

/** Companies the caller may use for this screen/action; 403 for one outside them. */
const scope = (res, modul, action, compc) => {
  const list = res.locals.access.companiesFor('MD', modul, action);
  if (compc && !list.includes(compc)) {
    res.status(403).json({ detail: NO_ACCESS });
    return null;
  }
  return compc ? [compc] : list;
};

/** Screens that need the filter lists; holding view on any one opens them. */
export const MD_SCREENS = ['MD_DAILY_RPT', 'MD_VISITS', 'MD_PRICE_CMP', 'MD_PRICE_TREND', 'MD_FEEDBACK', 'MD_ACTIVITY', 'MD_MASTERS'];
export const anyScreenGate = (screens) => requireAnyPermission('MD', screens, 'view');

/** Union of the companies the caller may view on any of these screens. */
const companiesForAny = (res, screens) =>
  [...new Set(screens.flatMap((m) => res.locals.access.companiesFor('MD', m, 'view')))];

export const filterLists = async (req, res, next) => {
  try { res.json(await web.filterLists(companiesForAny(res, MD_SCREENS))); } catch (err) { next(err); }
};

const actor = (res) => res.locals.access?.usrid ?? null;

export const listMasters = async (req, res, next) => {
  try {
    const { params, query } = res.locals.validated;
    const companies = scope(res, 'MD_MASTERS', 'view', query.compc);
    if (!companies) return;
    res.json(await web.listMasters(params.kind, companies, query.include_inactive === '1'));
  } catch (err) { next(err); }
};

const parseFields = (res, kind, body, partial) => {
  const schema = partial ? masterFields[kind].partial() : masterFields[kind];
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    res.status(422).json({ detail: parsed.error.issues.map((i) => ({ type: i.code, loc: ['body', ...i.path], msg: i.message, input: null })) });
    return null;
  }
  return parsed.data;
};

const webResult = (res, out) =>
  out.error ? res.status(out.error.status).json({ detail: { code: out.error.code, message: out.error.message } }) : res.json(out.result);

export const createMaster = async (req, res, next) => {
  try {
    const { params, body } = res.locals.validated;
    if (!scope(res, 'MD_MASTERS', 'add', body.compc)) return;
    const fields = parseFields(res, params.kind, req.body, false);
    if (!fields) return;
    webResult(res, await web.createMaster(params.kind, body.compc, fields, actor(res)));
  } catch (err) { next(err); }
};

const ownedItem = async (res, kind, id) => {
  const compc = await web.masterCompany(kind, id);
  if (!compc) { res.status(404).json({ detail: 'Not found' }); return null; }
  return scope(res, 'MD_MASTERS', 'edit', compc) ? compc : null;
};

export const updateMaster = async (req, res, next) => {
  try {
    const { params } = res.locals.validated;
    const compc = await ownedItem(res, params.kind, params.id);
    if (!compc) return;
    const fields = parseFields(res, params.kind, req.body, true);
    if (!fields) return;
    webResult(res, await web.updateMaster(params.kind, params.id, compc, fields, actor(res)));
  } catch (err) { next(err); }
};

export const setMasterStatus = async (req, res, next) => {
  try {
    const { params, body } = res.locals.validated;
    if (!(await ownedItem(res, params.kind, params.id))) return;
    webResult(res, await web.setMasterActive(params.kind, params.id, body.active, actor(res)));
  } catch (err) { next(err); }
};

export const listVisits = async (req, res, next) => {
  try {
    const q = res.locals.validated.query;
    const companies = scope(res, 'MD_VISITS', res.locals.mdAction, q.compc);
    if (!companies) return;
    res.json(await web.listVisits(q, companies, { page: q.page, pageSize: q.page_size, all: res.locals.mdAction === 'export' }));
  } catch (err) { next(err); }
};

export const visitDetail = async (req, res, next) => {
  try {
    const companies = scope(res, 'MD_VISITS', 'view');
    const d = await web.visitDetail(res.locals.validated.params.id, companies);
    return d ? res.json(d) : res.status(404).json({ detail: 'Visit not found' });
  } catch (err) { next(err); }
};

export const PHOTO_SCREENS = ['MD_VISITS', 'MD_DAILY_RPT'];

export const visitPhoto = async (req, res, next) => {
  try {
    const { id, shop_id: shopId } = res.locals.validated.params;
    // The daily report links photos too, so either right opens them.
    const abs = await web.visitShopPhoto(id, shopId, companiesForAny(res, PHOTO_SCREENS));
    if (!abs || !fs.existsSync(abs)) {
      if (abs) logger.warn(`[MARKET] photo file missing on disk: ${abs}`);
      return res.status(404).json({ detail: 'No photo' });
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(abs);
  } catch (err) { next(err); }
};

/** One handler per report: same filters, same rows for screen and download. */
const report = (fn) => async (req, res, next) => {
  try {
    const q = res.locals.validated.query;
    const companies = scope(res, res.locals.mdScreen, res.locals.mdAction, q.compc);
    if (!companies) return;
    res.json({ filters: q, rows: await fn(q, companies) });
  } catch (err) { next(err); }
};

export const dailyReport = async (req, res, next) => {
  try {
    const q = res.locals.validated.query;
    const companies = scope(res, 'MD_DAILY_RPT', res.locals.mdAction, q.compc);
    if (!companies) return;
    res.json(await web.dailyReport(q, companies));
  } catch (err) { next(err); }
};
export const priceComparison = report(web.priceComparison);
export const priceTrend = report(web.priceTrend);
export const feedbackSummary = report(web.feedbackSummary);
export const employeeActivity = report(web.employeeActivity);
