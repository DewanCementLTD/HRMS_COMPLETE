import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeVisit, hasContent, totalQty, isRealDate, labelFromNominatim } from '../src/services/marketRules.js';
import { visitSubmitSchema } from '../src/models/marketData.schema.js';
import { featureGate } from '../src/controllers/marketData.controller.js';
import marketRoutes from '../src/routes/marketData.routes.js';

const base = { client_ref: 'ref-0001-abcd', visit_date: '2026-12-20' };
const parse = (body) => visitSubmitSchema.safeParse({ ...base, ...body });
const clean = (body) => normalizeVisit(parse(body).data);

test('blank and zero stay different; brand rows with nothing entered are dropped', () => {
  const v = clean({
    shops: [{
      line_id: 'L1',
      brands: [
        { brand_id: 1, qty: 0, wholesale_price: 1390, retail_price: null },
        { brand_id: 2 },
        { brand_id: 3, qty: null, wholesale_price: null, retail_price: null, other_brand_name: '  ' },
      ],
    }],
  });
  assert.deepEqual(v.shops[0].brands, [{ brand_id: 1, qty: 0, wholesale_price: 1390, retail_price: null, other_brand_name: null }]);
});

test('a visit with only one price is content; an empty one (or only a market / shop picked) is not', () => {
  assert.equal(hasContent(clean({ shops: [{ line_id: 'L1', brands: [{ brand_id: 1, retail_price: 1450 }] }] })), true);
  assert.equal(hasContent(clean({})), false);
  assert.equal(hasContent(clean({ market_id: 3, shops: [{ line_id: 'L1', retailer_id: 4, brands: [{ brand_id: 1 }] }] })), false);
  assert.equal(hasContent(clean({ feedback_text: '   ' })), false);
  assert.equal(hasContent(clean({ reason_ids: [2] })), true);
  assert.equal(hasContent(clean({ shops: [{ line_id: 'L1', typed_location: 'Mansehra City' }] })), true);
});

test('total quantity: sum of entered quantities, blank when all are blank, 0 when 0', () => {
  assert.equal(totalQty([{ qty: null }, { qty: null }]), null);
  assert.equal(totalQty([]), null);
  assert.equal(totalQty([{ qty: 0 }, { qty: null }]), 0);
  assert.equal(totalQty([{ qty: 10 }, { qty: 5 }, { qty: null }]), 15);
});

test('values must be sensible: no negatives, whole quantities, prices to 2 decimals', () => {
  const shop = (b) => ({ shops: [{ line_id: 'L1', brands: [{ brand_id: 1, ...b }] }] });
  assert.equal(parse(shop({ qty: -1 })).success, false);
  assert.equal(parse(shop({ qty: 2.5 })).success, false);
  assert.equal(parse(shop({ wholesale_price: -5 })).success, false);
  assert.equal(parse(shop({ retail_price: 1450.125 })).success, false);
  assert.equal(parse(shop({ retail_price: 1450.25 })).success, true);
  assert.equal(parse(shop({ qty: '10' })).success, false); // numbers only
});

test('repeated line ids or brands in one shop are refused; GPS must be a real point', () => {
  assert.equal(parse({ shops: [{ line_id: 'A' }, { line_id: 'A' }] }).success, false);
  assert.equal(parse({ shops: [{ line_id: 'A', brands: [{ brand_id: 1, qty: 1 }, { brand_id: 1, qty: 2 }] }] }).success, false);
  assert.equal(parse({ gps: { latitude: 120, longitude: 73 } }).success, false);
  const g = clean({ gps: { latitude: 34.33, longitude: 73.2, accuracy: 12, mocked: true, captured_at: '2026-12-20T10:00:00+05:00' } }).gps;
  assert.equal(g.mocked, true);
  assert.ok(g.captured_at instanceof Date);
  assert.equal(clean({}).gps, null); // missing location is accepted
});

test('client_ref is required and safe; dates must be real', () => {
  assert.equal(visitSubmitSchema.safeParse({ visit_date: '2026-12-20' }).success, false);
  assert.equal(parse({ client_ref: 'bad ref with spaces' }).success, false);
  assert.equal(isRealDate('2026-02-30'), false);
  assert.equal(isRealDate('2026-12-20'), true);
});

test('place name label matches the web LocationPanel', () => {
  assert.equal(labelFromNominatim({ address: { road: 'Abbottabad Rd', suburb: 'Shinkiari', city: 'Mansehra' } }), 'Abbottabad Rd, Shinkiari, Mansehra');
  assert.equal(labelFromNominatim({ display_name: 'A, B, C, D' }), 'A, B, C');
  assert.equal(labelFromNominatim({}), null);
});

test('without MARKET_DATA_ENABLED (sysnovix) every /market route is a 404', () => {
  let status = 0;
  let nextCalled = false;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  featureGate({}, res, () => { nextCalled = true; });
  assert.equal(status, 404);
  assert.equal(nextCalled, false);
});

test('no route can change or delete a submitted visit', () => {
  const routes = marketRoutes.stack.filter((l) => l.route).map((l) => ({ path: l.route.path, methods: Object.keys(l.route.methods) }));
  const visitWrites = routes.filter((r) => /visits/.test(r.path) && r.methods.some((m) => ['put', 'patch', 'delete'].includes(m)));
  assert.deepEqual(visitWrites, []);
  // the only POSTs on visits are submit and the shop photo
  assert.deepEqual(
    routes.filter((r) => /visits/.test(r.path) && r.methods.includes('post')).map((r) => r.path).sort(),
    ['/app/visits', '/app/visits/:client_ref/shops/:line_id/photo'],
  );
});

test('filter lists and photos open with view on any MD screen; RBAC off -> 404', async () => {
  const { MD_SCREENS, PHOTO_SCREENS } = await import('../src/controllers/marketData.controller.js');
  const { requireAnyPermission } = await import('../src/middlewares/permission.middleware.js');
  assert.deepEqual([...MD_SCREENS].sort(), ['MD_ACTIVITY', 'MD_DAILY_RPT', 'MD_FEEDBACK', 'MD_MASTERS', 'MD_PRICE_CMP', 'MD_PRICE_TREND', 'MD_VISITS']);
  assert.deepEqual(PHOTO_SCREENS, ['MD_VISITS', 'MD_DAILY_RPT']); // the daily report links photos too
  const paths = marketRoutes.stack.filter((l) => l.route).map((l) => l.route.path);
  assert.ok(paths.includes('/filters'));
  let status = 0;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  await requireAnyPermission('MD', MD_SCREENS, 'view')({ headers: {}, query: {} }, res, () => assert.fail('must not pass'));
  assert.equal(status, 404); // tests run without RBAC_ENABLED, like sysnovix
});

test('new market / retailer typed on the phone: never with an id, a new retailer needs a market, spaces tidied', () => {
  const shop = (s) => ({ line_id: 'L1', brands: [], ...s });
  assert.equal(parse({ market_id: 1, new_market_name: 'Saddar' }).success, false);
  assert.equal(parse({ shops: [shop({ new_retailer_name: 'Ali Traders' })] }).success, false, 'no market');
  assert.equal(parse({ market_id: 1, shops: [shop({ retailer_id: 2, new_retailer_name: 'Ali Traders' })] }).success, false);
  assert.equal(parse({ new_market_name: 'Saddar', shops: [shop({ new_retailer_name: 'Ali Traders' })] }).success, true);
  assert.equal(parse({ market_id: 1, shops: [shop({ new_retailer_name: 'Ali Traders' })] }).success, true);
  assert.equal(parse({ new_market_name: 'x'.repeat(101) }).success, false);
  const v = clean({ new_market_name: '  Saddar   Bazar ', shops: [shop({ new_retailer_name: ' Ali  Traders ' })] });
  assert.equal(v.new_market_name, 'Saddar Bazar');
  assert.equal(v.shops[0].new_retailer_name, 'Ali Traders');
  assert.equal(clean({ new_market_name: '   ' }).new_market_name, null);
});

test('new market city and new trader contact / address: only with the new name, phone checked, tidied', () => {
  const shop = (x) => ({ line_id: 'L1', brands: [], ...x });
  assert.equal(parse({ new_market_name: 'Saddar', new_market_city: 'Hattar' }).success, true);
  assert.equal(parse({ market_id: 1, new_market_city: 'Hattar' }).success, false, 'city without a new market');
  const ok = shop({ new_retailer_name: 'Ali Traders', new_retailer_contact_no: '+92 300-1234567', new_retailer_address: 'Main road' });
  assert.equal(parse({ market_id: 1, shops: [ok] }).success, true);
  assert.equal(parse({ market_id: 1, shops: [shop({ retailer_id: 2, new_retailer_contact_no: '0300' })] }).success, false, 'contact without a new trader');
  assert.equal(parse({ market_id: 1, shops: [shop({ new_retailer_name: 'A', new_retailer_contact_no: 'call me' })] }).success, false, 'not a phone');
  assert.equal(parse({ market_id: 1, shops: [shop({ new_retailer_name: 'A', new_retailer_address: 'x'.repeat(301) })] }).success, false);
  const v = clean({ new_market_name: 'Saddar', new_market_city: '  Hattar  ', market_id: null, shops: [shop({ new_retailer_name: 'A', new_retailer_contact_no: ' 0300 ', new_retailer_address: '  ' })] });
  assert.equal(v.new_market_city, 'Hattar');
  assert.equal(v.shops[0].new_retailer_contact_no, '0300');
  assert.equal(v.shops[0].new_retailer_address, null);
});

test('a 422 about a shop names its line_id', async () => {
  const { appSubmit } = await import('../src/controllers/marketData.controller.js');
  let status, body;
  const res = { locals: {}, status(s) { status = s; return this; }, json(b) { body = b; return this; } };
  await appSubmit({ body: { client_ref: 'ref-0001-abcd', visit_date: '2026-12-20', shops: [{ line_id: 'L9', new_retailer_name: 'Ali' }] } }, res, (e) => { throw e; });
  assert.equal(status, 422);
  assert.equal(body.code, 'INVALID');
  assert.equal(body.line_id, 'L9');
});
