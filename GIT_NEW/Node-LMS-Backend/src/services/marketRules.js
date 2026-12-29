/**
 * Market Data rules with no database: cleaning a submitted visit, deciding if
 * it is empty, and the per-shop total. Kept pure so the tests can pin them.
 */

/** Trimmed text, or null when nothing is left. */
export const cleanText = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s : null;
};

/** A typed name: trimmed, inner spaces collapsed, null when empty. */
export const cleanName = (v) => {
  const s = cleanText(v);
  return s ? s.replace(/\s+/g, ' ') : null;
};

const num = (v) => (v === undefined || v === null ? null : v);

const cleanGps = (g) => (g ? {
  latitude: g.latitude,
  longitude: g.longitude,
  accuracy: num(g.accuracy),
  captured_at: g.captured_at ? new Date(g.captured_at) : null,
  mocked: g.mocked == null ? null : !!g.mocked,
} : null);

const brandHasData = (b) =>
  b.qty !== null || b.wholesale_price !== null || b.retail_price !== null || b.other_brand_name !== null;

/**
 * A validated visit (marketData.schema visitSubmitSchema) with blanks made
 * null, text trimmed and brand rows without any figure dropped. 0 stays 0.
 */
export const normalizeVisit = (v) => ({
  client_ref: v.client_ref,
  visit_date: v.visit_date,
  product_id: num(v.product_id),
  market_id: num(v.market_id),
  new_market_name: cleanName(v.new_market_name),
  new_market_city: cleanName(v.new_market_city),
  feedback_text: cleanText(v.feedback_text),
  reason_ids: [...new Set(v.reason_ids ?? [])],
  gps: cleanGps(v.gps),
  app_version: cleanText(v.app_version),
  shops: (v.shops ?? []).map((s) => ({
    line_id: s.line_id,
    retailer_id: num(s.retailer_id),
    new_retailer_name: cleanName(s.new_retailer_name),
    new_retailer_contact_no: cleanName(s.new_retailer_contact_no),
    new_retailer_address: cleanText(s.new_retailer_address),
    typed_location: cleanText(s.typed_location),
    note: cleanText(s.note),
    gps: cleanGps(s.gps),
    brands: (s.brands ?? [])
      .map((b) => ({
        brand_id: b.brand_id,
        qty: num(b.qty),
        wholesale_price: num(b.wholesale_price),
        retail_price: num(b.retail_price),
        other_brand_name: cleanText(b.other_brand_name),
      }))
      .filter(brandHasData),
  })),
});

/**
 * Did the user enter anything? Picking a market or a shop alone does not
 * count (same rule as the app); text, a reason or any figure does.
 */
export const hasContent = (nv) =>
  nv.feedback_text !== null ||
  nv.reason_ids.length > 0 ||
  nv.shops.some((s) => s.typed_location !== null || s.note !== null || s.brands.length > 0);

/** Sum of the quantities entered; null when every quantity is blank. */
export const totalQty = (brands) => {
  const q = brands.map((b) => b.qty).filter((x) => x !== null && x !== undefined);
  return q.length ? q.reduce((a, b) => a + b, 0) : null;
};

/** Today's date (YYYY-MM-DD) in the server's own time zone. */
export const localToday = (now = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
};

/** A real calendar date (rejects 2026-02-30). */
export const isRealDate = (day) => {
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
};

/** Place name from a Nominatim reverse answer: same label the web's LocationPanel shows. */
export const labelFromNominatim = (d) => {
  const a = d?.address || {};
  const parts = [
    a.road || a.pedestrian || a.footway,
    a.suburb || a.neighbourhood || a.city_district,
    a.city || a.town || a.village,
  ].filter(Boolean);
  const label = parts.join(', ') || (d?.display_name ? d.display_name.split(',').slice(0, 3).join(',').trim() : '');
  return label ? label.slice(0, 300) : null;
};
