import { z } from 'zod';

// ── Mobile: submit a visit ──
// Blank = null (or left out), zero = 0. Nothing here is mandatory except the
// visit's own reference, date and each shop's line id; the "completely empty
// visit" rule is applied after cleaning (services/marketRules.js).

const id = z.number().int().positive();
const text = (max) => z.string().max(max).nullable().optional();
const twoDecimals = (v) => v == null || Math.abs(Math.round(v * 100) - v * 100) < 1e-6;
const price = z.number().min(0).max(10_000_000).refine(twoDecimals, 'At most 2 decimal places').nullable().optional();
const phone = z.string().trim().max(30).regex(/^[\d+\s()-]*$/, 'Not a phone number').nullable().optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

const gps = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(10_000_000).nullable().optional(),
  captured_at: z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), 'Not a date-time').nullable().optional(),
  mocked: z.boolean().nullable().optional(),
}).nullable().optional();

const brand = z.object({
  brand_id: id,
  qty: z.number().int('Quantity must be a whole number').min(0).max(10_000_000).nullable().optional(),
  wholesale_price: price,
  retail_price: price,
  other_brand_name: text(100),
});

const shop = z.object({
  line_id: z.string().trim().min(1).max(64),
  retailer_id: id.nullable().optional(),
  // A trader not in the list yet: saved to the visit's market (found by name, else added).
  new_retailer_name: text(100),
  // Only with new_retailer_name: saved on the new trader (or fills a blank on the existing one).
  new_retailer_contact_no: phone,
  new_retailer_address: text(300),
  typed_location: text(200),
  note: text(1000),
  gps,
  brands: z.array(brand).max(100).default([]),
});

export const visitSubmitSchema = z.object({
  client_ref: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9._:-]+$/, 'Letters, digits and . _ : - only'),
  visit_date: day,
  product_id: id.nullable().optional(),
  market_id: id.nullable().optional(),
  // A market not in the list yet: found by name in the company, else added.
  new_market_name: text(100),
  new_market_city: text(100), // only with new_market_name
  feedback_text: text(2000),
  reason_ids: z.array(id).max(50).default([]),
  gps,
  app_version: text(30),
  shops: z.array(shop).max(100).default([]),
}).superRefine((v, ctx) => {
  const filled = (t) => typeof t === 'string' && t.trim() !== '';
  if (v.market_id != null && filled(v.new_market_name)) {
    ctx.addIssue({ code: 'custom', path: ['new_market_name'], message: 'Send market_id or new_market_name, not both' });
  }
  if (filled(v.new_market_city) && !filled(v.new_market_name)) {
    ctx.addIssue({ code: 'custom', path: ['new_market_city'], message: 'new_market_city goes with new_market_name' });
  }
  const hasMarket = v.market_id != null || filled(v.new_market_name);
  const lines = new Set();
  v.shops.forEach((s, i) => {
    if (filled(s.new_retailer_name)) {
      if (s.retailer_id != null) ctx.addIssue({ code: 'custom', path: ['shops', i, 'new_retailer_name'], message: 'Send retailer_id or new_retailer_name, not both' });
      if (!hasMarket) ctx.addIssue({ code: 'custom', path: ['shops', i, 'new_retailer_name'], message: 'Choose or add the market before adding a new retailer' });
    }
    for (const k of ['new_retailer_contact_no', 'new_retailer_address']) {
      if (filled(s[k]) && !filled(s.new_retailer_name)) ctx.addIssue({ code: 'custom', path: ['shops', i, k], message: `${k} goes with new_retailer_name` });
    }
    if (lines.has(s.line_id)) ctx.addIssue({ code: 'custom', path: ['shops', i, 'line_id'], message: 'line_id is repeated' });
    lines.add(s.line_id);
    const brands = new Set();
    s.brands.forEach((b, j) => {
      if (brands.has(b.brand_id)) ctx.addIssue({ code: 'custom', path: ['shops', i, 'brands', j, 'brand_id'], message: 'Brand is repeated for this shop' });
      brands.add(b.brand_id);
    });
  });
});

export const appVisitListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const placeNameSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

// ── Web: master lists ──
const kind = z.enum(['products', 'brands', 'markets', 'retailers', 'reasons']);
const compc = z.string().trim().min(1).max(2);
const name = z.string().trim().min(1, 'Name is required').max(100);
const optText = (max) => z.string().trim().max(max).nullable().optional();
const yn = z.boolean().optional();
const sortOrder = z.coerce.number().int().min(0).max(99999).optional();

// Fields each list accepts; the service checks the parent belongs to the same company.
export const masterFields = {
  products: z.object({ name, unit_name: z.string().trim().min(1, 'Unit is required').max(30), sort_order: sortOrder }),
  brands: z.object({ name, product_id: id, sort_order: sortOrder, is_own: yn, is_others: yn }),
  markets: z.object({ name, city_name: optText(100), sort_order: sortOrder }),
  retailers: z.object({ name, market_id: id, contact_no: z.string().trim().max(30).regex(/^[\d+\s()-]*$/, 'Not a phone number').nullable().optional(), address: optText(300), sort_order: sortOrder }),
  reasons: z.object({ name, sort_order: sortOrder }),
};

export const listMastersSchema = z.object({
  params: z.object({ kind }),
  query: z.object({ compc: compc.optional(), include_inactive: z.enum(['0', '1']).optional() }),
});
export const createMasterSchema = z.object({
  params: z.object({ kind }),
  body: z.object({ compc }).passthrough(),
});
export const updateMasterSchema = z.object({
  params: z.object({ kind, id: z.coerce.number().int().positive() }),
  body: z.object({}).passthrough(),
});
export const masterStatusSchema = z.object({
  params: z.object({ kind, id: z.coerce.number().int().positive() }),
  body: z.object({ active: z.boolean() }),
});

// ── Web: visits and reports ──
const flag = z.enum(['0', '1', 'true', 'false']).optional();
const optId = z.coerce.number().int().positive().optional();
const filters = {
  compc: compc.optional(),
  date_from: day.optional(),
  date_to: day.optional(),
  market_id: optId,
  retailer_id: optId,
  brand_id: optId,
  empcode: z.string().trim().min(1).max(30).optional(),
  export: flag,
};

export const visitsQuerySchema = z.object({
  query: z.object({
    ...filters,
    page: z.coerce.number().int().min(1).default(1),
    page_size: z.coerce.number().int().min(1).max(200).default(50),
  }),
});
export const reportQuerySchema = z.object({ query: z.object(filters) });
export const dailyQuerySchema = z.object({ query: z.object({ ...filters, date: day }) });
export const trendQuerySchema = z.object({
  query: z.object({ ...filters, period: z.enum(['day', 'week', 'month']).default('week') }),
});
export const visitParamSchema = z.object({ params: z.object({ id: z.coerce.number().int().positive() }) });
export const visitPhotoSchema = z.object({
  params: z.object({ id: z.coerce.number().int().positive(), shop_id: z.coerce.number().int().positive() }),
});
