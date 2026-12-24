import { Router } from 'express';
import { validate } from '../middlewares/validate.middleware.js';
import { requirePermission } from '../middlewares/permission.middleware.js';
import { singleImageUpload } from '../utils/imageUpload.js';
import * as s from '../models/marketData.schema.js';
import * as c from '../controllers/marketData.controller.js';

// Mounted at /market. YDC only: every route is 404 unless MARKET_DATA_ENABLED.
// Tables: sql/2026-12-24_market_data.sql. API: docs/MARKET_DATA_API.md.
// There is deliberately NO route that changes or deletes a submitted visit.
const router = Router();
router.use(c.featureGate);

// ── Mobile app: Bearer <session_token> + HR_EMP_MASTER.MARKET_ENTRY = 'Y', checked every request ──
router.get('/app/form', c.requireMarketEntry, c.appForm); // GET /market/app/form
router.post('/app/visits', c.requireMarketEntry, c.appSubmit); // POST /market/app/visits  JSON visit
router.post('/app/visits/:client_ref/shops/:line_id/photo', c.requireMarketEntry, singleImageUpload(8 * 1024 * 1024), c.appPhoto); // form-data file=<jpeg|png>
router.get('/app/visits', c.requireMarketEntry, c.appVisits); // GET /market/app/visits?page=1&limit=20
router.get('/app/visits/:visit_id', c.requireMarketEntry, c.appVisit); // GET /market/app/visits/12
router.get('/app/place-name', c.requireMarketEntry, c.appPlaceName); // GET /market/app/place-name?lat=34.33&lng=73.2

// ── Web portal: RBAC (module MD) + company scope, every request and download ──
router.get('/masters/:kind', validate(s.listMastersSchema), requirePermission('MD', 'MD_MASTERS', 'view'), c.listMasters);
router.post('/masters/:kind', validate(s.createMasterSchema), requirePermission('MD', 'MD_MASTERS', 'add'), c.createMaster);
router.put('/masters/:kind/:id', validate(s.updateMasterSchema), requirePermission('MD', 'MD_MASTERS', 'edit'), c.updateMaster);
router.put('/masters/:kind/:id/status', validate(s.masterStatusSchema), requirePermission('MD', 'MD_MASTERS', 'edit'), c.setMasterStatus);

// Dropdown lists for the report filters: view on any MD screen.
router.get('/filters', c.anyScreenGate(c.MD_SCREENS), c.filterLists);

router.get('/visits', validate(s.visitsQuerySchema), c.reportGate('MD_VISITS'), c.listVisits);
router.get('/visits/:id', validate(s.visitParamSchema), requirePermission('MD', 'MD_VISITS', 'view'), c.visitDetail);
router.get('/visits/:id/shops/:shop_id/photo', validate(s.visitPhotoSchema), c.anyScreenGate(c.PHOTO_SCREENS), c.visitPhoto);

// ?export=1 needs the export right and returns every row (the web builds CSV / PDF from it).
router.get('/reports/daily', validate(s.dailyQuerySchema), c.reportGate('MD_DAILY_RPT'), c.dailyReport);
router.get('/reports/price-comparison', validate(s.reportQuerySchema), c.reportGate('MD_PRICE_CMP'), c.priceComparison);
router.get('/reports/price-trend', validate(s.trendQuerySchema), c.reportGate('MD_PRICE_TREND'), c.priceTrend);
router.get('/reports/feedback', validate(s.reportQuerySchema), c.reportGate('MD_FEEDBACK'), c.feedbackSummary);
router.get('/reports/activity', validate(s.reportQuerySchema), c.reportGate('MD_ACTIVITY'), c.employeeActivity);

export default router;
