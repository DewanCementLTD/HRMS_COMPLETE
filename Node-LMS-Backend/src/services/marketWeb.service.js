/**
 * Market Data: the web portal side (master lists, visit list, reports).
 * Every function takes the list of companies the caller may see for that
 * screen/action (RBAC, resolved in the controller) and never reads outside it.
 * Reports return all matching rows; CSV/PDF are built by the web from the same
 * answer, so a download always matches the screen.
 */
import oracledb from 'oracledb';
import { getDirectConnection } from '../config/database.js';
import { inList, getVisitDetail, shopPhotoPath } from './marketVisit.service.js';

const OBJ = { outFormat: oracledb.OUT_FORMAT_OBJECT };
const fail = (status, code, message) => ({ error: { status, code, message } });
const iso = (d) => (d ? new Date(d).toISOString() : null);

const withConnection = async (fn) => {
  let connection;
  try {
    connection = await getDirectConnection();
    return await fn(connection);
  } finally {
    await connection?.close();
  }
};

// ── Master lists ──

// Column names are fixed here, never taken from the request.
export const KINDS = {
  products: { table: 'MD_PRODUCT', key: 'PRODUCT_ID', cols: { name: 'NAME', unit_name: 'UNIT_NAME', sort_order: 'SORT_ORDER' } },
  brands: {
    table: 'MD_BRAND', key: 'BRAND_ID',
    cols: { name: 'NAME', product_id: 'PRODUCT_ID', sort_order: 'SORT_ORDER', is_own: 'IS_OWN', is_others: 'IS_OTHERS' },
    parent: { field: 'product_id', table: 'MD_PRODUCT', key: 'PRODUCT_ID', label: 'product' },
  },
  markets: { table: 'MD_MARKET', key: 'MARKET_ID', cols: { name: 'NAME', city_name: 'CITY_NAME', sort_order: 'SORT_ORDER' } },
  retailers: {
    table: 'MD_RETAILER', key: 'RETAILER_ID',
    cols: { name: 'NAME', market_id: 'MARKET_ID', contact_no: 'CONTACT_NO', address: 'ADDRESS', sort_order: 'SORT_ORDER' },
    parent: { field: 'market_id', table: 'MD_MARKET', key: 'MARKET_ID', label: 'market' },
  },
  reasons: { table: 'MD_FEEDBACK_REASON', key: 'REASON_ID', cols: { name: 'NAME', sort_order: 'SORT_ORDER' } },
};
const YN = new Set(['is_own', 'is_others']);
const toDb = (field, v) => (YN.has(field) ? (v ? 'Y' : 'N') : v ?? null);
const fromDb = (field, v) => (YN.has(field) ? v === 'Y' : v);

const rowOut = (kind, r) => {
  const k = KINDS[kind];
  const out = { id: r[k.key], compc: r.COMPC, active: r.STATS === 'A' };
  for (const [f, c] of Object.entries(k.cols)) out[f] = fromDb(f, r[c]);
  out.updated_by = r.UPDATED_BY ?? r.CREATED_BY;
  out.updated_at = iso(r.UPDATED_AT ?? r.CREATED_AT);
  return out;
};

export const listMasters = (kind, companies, includeInactive) => withConnection(async (connection) => {
  if (!companies.length) return [];
  const k = KINDS[kind];
  const l = inList('c', companies);
  const rows = (await connection.execute(
    `SELECT * FROM ${k.table} WHERE COMPC IN (${l.sql}) ${includeInactive ? '' : "AND STATS = 'A'"}
      ORDER BY COMPC, SORT_ORDER, NAME`, l.binds, OBJ,
  )).rows;
  return rows.map((r) => rowOut(kind, r));
});

const dupName = (err) => err?.errorNum === 1 && /_NAME_UQ/i.test(err.message);

const checkParent = async (connection, kind, fields, compc) => {
  const p = KINDS[kind].parent;
  if (!p || fields[p.field] == null) return null;
  const r = (await connection.execute(
    `SELECT COMPC FROM ${p.table} WHERE ${p.key} = :id`, { id: fields[p.field] }, OBJ,
  )).rows[0];
  return r && r.COMPC === compc ? null : fail(422, 'BAD_PARENT', `That ${p.label} is not in the same company`);
};

export const createMaster = (kind, compc, fields, actor) => withConnection(async (connection) => {
  const k = KINDS[kind];
  const bad = await checkParent(connection, kind, fields, compc);
  if (bad) return bad;
  const cols = Object.keys(k.cols).filter((f) => fields[f] !== undefined);
  const binds = { compc, actor, out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } };
  cols.forEach((f) => { binds[`f_${f}`] = toDb(f, fields[f]); });
  try {
    const r = await connection.execute(
      `INSERT INTO ${k.table} (COMPC, ${cols.map((f) => k.cols[f]).join(', ')}, CREATED_BY)
       VALUES (:compc, ${cols.map((f) => `:f_${f}`).join(', ')}, :actor)
       RETURNING ${k.key} INTO :out_id`,
      binds, { autoCommit: true },
    );
    return { result: { id: r.outBinds.out_id[0] } };
  } catch (err) {
    if (dupName(err)) return fail(409, 'DUPLICATE', 'An item with this name already exists');
    throw err;
  }
});

/** The company of one list item, or null. */
export const masterCompany = (kind, id) => withConnection(async (connection) => {
  const k = KINDS[kind];
  return (await connection.execute(`SELECT COMPC FROM ${k.table} WHERE ${k.key} = :id`, { id }, OBJ)).rows[0]?.COMPC ?? null;
});

export const updateMaster = (kind, id, compc, fields, actor) => withConnection(async (connection) => {
  const k = KINDS[kind];
  const bad = await checkParent(connection, kind, fields, compc);
  if (bad) return bad;
  const cols = Object.keys(k.cols).filter((f) => fields[f] !== undefined);
  if (!cols.length) return fail(422, 'NOTHING_TO_CHANGE', 'Nothing to change');
  const binds = { id, actor };
  cols.forEach((f) => { binds[`f_${f}`] = toDb(f, fields[f]); });
  try {
    await connection.execute(
      `UPDATE ${k.table} SET ${cols.map((f) => `${k.cols[f]} = :f_${f}`).join(', ')}, UPDATED_BY = :actor, UPDATED_AT = SYSDATE
        WHERE ${k.key} = :id`,
      binds, { autoCommit: true },
    );
    return { result: { id } };
  } catch (err) {
    if (dupName(err)) return fail(409, 'DUPLICATE', 'An item with this name already exists');
    throw err;
  }
});

export const setMasterActive = (kind, id, active, actor) => withConnection(async (connection) => {
  const k = KINDS[kind];
  await connection.execute(
    `UPDATE ${k.table} SET STATS = :st, UPDATED_BY = :actor, UPDATED_AT = SYSDATE WHERE ${k.key} = :id`,
    { st: active ? 'A' : 'I', actor, id }, { autoCommit: true },
  );
  return { result: { id, active } };
});

// ── Filters shared by the visit list and reports ──

/**
 * WHERE clause on MD_VISIT v for the filters, limited to `companies`.
 * Retailer and brand filters keep a visit when any of its shops matches.
 */
export const visitWhere = (f, companies) => {
  const l = inList('c', companies);
  const parts = [`v.COMPC IN (${l.sql})`];
  const binds = { ...l.binds };
  if (f.date_from) { parts.push(`v.VISIT_DATE >= TO_DATE(:df, 'YYYY-MM-DD')`); binds.df = f.date_from; }
  if (f.date_to) { parts.push(`v.VISIT_DATE <= TO_DATE(:dt, 'YYYY-MM-DD')`); binds.dt = f.date_to; }
  if (f.date) { parts.push(`v.VISIT_DATE = TO_DATE(:dd, 'YYYY-MM-DD')`); binds.dd = f.date; }
  if (f.market_id) { parts.push('v.MARKET_ID = :mid'); binds.mid = f.market_id; }
  if (f.empcode) { parts.push('v.EMPCODE = :emp'); binds.emp = f.empcode; }
  if (f.retailer_id) {
    parts.push('EXISTS (SELECT 1 FROM MD_VISIT_SHOP fs WHERE fs.VISIT_ID = v.VISIT_ID AND fs.RETAILER_ID = :rid)');
    binds.rid = f.retailer_id;
  }
  if (f.brand_id) {
    parts.push(`EXISTS (SELECT 1 FROM MD_VISIT_SHOP fs JOIN MD_VISIT_BRAND fb ON fb.SHOP_ID = fs.SHOP_ID
                         WHERE fs.VISIT_ID = v.VISIT_ID AND fb.BRAND_ID = :bid)`);
    binds.bid = f.brand_id;
  }
  return { sql: parts.join(' AND '), binds };
};

// ── Filter lists (report screens) ──

/** Dropdown lists for the report filters: companies, markets, retailers, brands and employees. */
export const filterLists = (companies) => withConnection(async (connection) => {
  if (!companies.length) return { companies: [], markets: [], retailers: [], brands: [], employees: [] };
  const l = inList('c', companies);
  const q = async (sql) => (await connection.execute(sql, l.binds, OBJ)).rows;
  const [cos, markets, retailers, brands, emps] = await Promise.all([
    q(`SELECT ci.COMPC, ci.DESCR, CASE WHEN EXISTS (SELECT 1 FROM MD_PRODUCT p WHERE p.COMPC = ci.COMPC) THEN 'Y' ELSE 'N' END AS HAS_MD
         FROM COMPANY_INFO ci WHERE ci.COMPC IN (${l.sql}) ORDER BY ci.COMPC`),
    q(`SELECT MARKET_ID, COMPC, NAME, CITY_NAME, STATS FROM MD_MARKET WHERE COMPC IN (${l.sql}) ORDER BY COMPC, SORT_ORDER, NAME`),
    q(`SELECT RETAILER_ID, COMPC, MARKET_ID, NAME, STATS FROM MD_RETAILER WHERE COMPC IN (${l.sql}) ORDER BY COMPC, SORT_ORDER, NAME`),
    q(`SELECT b.BRAND_ID, b.COMPC, b.PRODUCT_ID, b.NAME, b.IS_OWN, b.IS_OTHERS, b.STATS FROM MD_BRAND b
        WHERE b.COMPC IN (${l.sql}) ORDER BY b.COMPC, b.SORT_ORDER, b.NAME`),
    // Anyone who has sent a visit, plus anyone allowed to (so a new person shows before the first visit).
    q(`SELECT x.EMPCODE, MAX(h.NAME) AS NAME, MAX(x.COMPC) AS COMPC FROM (
         SELECT EMPCODE, COMPC FROM MD_VISIT WHERE COMPC IN (${l.sql})
         UNION SELECT EMPCODE, TO_CHAR(UNIT_ID) FROM HR_EMP_MASTER WHERE MARKET_ENTRY = 'Y' AND TO_CHAR(UNIT_ID) IN (${l.sql})
       ) x LEFT JOIN HR_EMP_MASTER h ON h.EMPCODE = x.EMPCODE
       GROUP BY x.EMPCODE ORDER BY 2`),
  ]);
  return {
    // has_market_data: the company has a product set up (reports list only those; the lists screen shows all).
    companies: cos.map((r) => ({ compc: r.COMPC, name: r.DESCR, has_market_data: r.HAS_MD === 'Y' })),
    markets: markets.map((r) => ({ id: r.MARKET_ID, compc: r.COMPC, name: r.NAME, city_name: r.CITY_NAME, active: r.STATS === 'A' })),
    retailers: retailers.map((r) => ({ id: r.RETAILER_ID, compc: r.COMPC, market_id: r.MARKET_ID, name: r.NAME, active: r.STATS === 'A' })),
    brands: brands.map((r) => ({
      id: r.BRAND_ID, compc: r.COMPC, product_id: r.PRODUCT_ID, name: r.NAME,
      is_own: r.IS_OWN === 'Y', is_others: r.IS_OTHERS === 'Y', active: r.STATS === 'A',
    })),
    employees: emps.map((r) => ({ empcode: r.EMPCODE, name: r.NAME, compc: r.COMPC })),
  };
});

// ── Visit list / detail / photo ──

export const listVisits = (f, companies, { page, pageSize, all }) => withConnection(async (connection) => {
  if (!companies.length) return { total: 0, visits: [] };
  const w = visitWhere(f, companies);
  const total = (await connection.execute(`SELECT COUNT(*) AS N FROM MD_VISIT v WHERE ${w.sql}`, w.binds, OBJ)).rows[0].N;
  const paging = all ? '' : 'OFFSET :o ROWS FETCH NEXT :n ROWS ONLY';
  const rows = (await connection.execute(
    `SELECT v.VISIT_ID, TO_CHAR(v.VISIT_DATE, 'YYYY-MM-DD') AS VISIT_DATE, v.RECEIVED_AT,
            CASE WHEN TRUNC(CAST(v.RECEIVED_AT AS DATE)) > v.VISIT_DATE THEN 'Y' ELSE 'N' END AS LATE,
            v.EMPCODE, h.NAME AS EMP_NAME, v.COMPC, ci.DESCR AS COMPANY_NAME, l.DESCR AS BRANCH_NAME,
            m.NAME AS MARKET_NAME, v.PLACE_NAME, v.GPS_MOCKED, v.FEEDBACK_TEXT,
            CASE WHEN v.GPS_LAT IS NULL THEN 'N' ELSE 'Y' END AS HAS_GPS,
            (SELECT COUNT(*) FROM MD_VISIT_SHOP s WHERE s.VISIT_ID = v.VISIT_ID) AS SHOPS
       FROM MD_VISIT v
       LEFT JOIN HR_EMP_MASTER h ON h.EMPCODE = v.EMPCODE
       LEFT JOIN COMPANY_INFO ci ON ci.COMPC = v.COMPC
       LEFT JOIN COM_LOCATION l ON TO_CHAR(l.COMPC) = v.COMPC AND l.LCODE = v.BRANCH_CODE
       LEFT JOIN MD_MARKET m ON m.MARKET_ID = v.MARKET_ID
      WHERE ${w.sql}
      ORDER BY v.VISIT_DATE DESC, v.VISIT_ID DESC ${paging}`,
    all ? w.binds : { ...w.binds, o: (page - 1) * pageSize, n: pageSize }, OBJ,
  )).rows;
  return {
    total,
    visits: rows.map((r) => ({
      visit_id: r.VISIT_ID, visit_date: r.VISIT_DATE, received_at: iso(r.RECEIVED_AT), late: r.LATE === 'Y',
      employee: { empcode: r.EMPCODE, name: r.EMP_NAME }, company: { compc: r.COMPC, name: r.COMPANY_NAME },
      branch_name: r.BRANCH_NAME, market_name: r.MARKET_NAME, place_name: r.PLACE_NAME, has_gps: r.HAS_GPS === 'Y',
      gps_mocked: r.GPS_MOCKED == null ? null : r.GPS_MOCKED === 'Y',
      feedback_text: r.FEEDBACK_TEXT, shops_count: r.SHOPS,
    })),
  };
});

export const visitDetail = (id, companies) => withConnection((connection) => getVisitDetail(connection, id, { companies }));

/** Photo path of a shop in a visit the caller may see, or null. */
export const visitShopPhoto = (visitId, shopId, companies) => withConnection(async (connection) => {
  if (!companies.length) return null;
  const l = inList('c', companies);
  const r = (await connection.execute(
    `SELECT s.PHOTO_FILE FROM MD_VISIT_SHOP s JOIN MD_VISIT v ON v.VISIT_ID = s.VISIT_ID
      WHERE s.SHOP_ID = :sid AND v.VISIT_ID = :vid AND v.COMPC IN (${l.sql})`,
    { sid: shopId, vid: visitId, ...l.binds }, OBJ,
  )).rows[0];
  return shopPhotoPath(r?.PHOTO_FILE);
});

// ── Reports ──

/**
 * Daily Market Visit Report: every submission of each employee on one day,
 * shops listed together like the paper form, with the company's brand columns.
 */
export const dailyReport = (f, companies) => withConnection(async (connection) => {
  if (!companies.length) return { date: f.date, companies: [] };
  const w = visitWhere(f, companies);
  const visits = (await connection.execute(
    `SELECT v.VISIT_ID, v.COMPC, ci.DESCR AS COMPANY_NAME, v.EMPCODE, h.NAME AS EMP_NAME, l.DESCR AS BRANCH_NAME,
            v.RECEIVED_AT, m.NAME AS MARKET_NAME, v.PLACE_NAME, v.FEEDBACK_TEXT, v.PRODUCT_ID,
            v.GPS_LAT, v.GPS_LNG, v.GPS_MOCKED,
            CASE WHEN TRUNC(CAST(v.RECEIVED_AT AS DATE)) > v.VISIT_DATE THEN 'Y' ELSE 'N' END AS LATE,
            p.NAME AS PRODUCT_NAME, p.UNIT_NAME
       FROM MD_VISIT v
       JOIN MD_PRODUCT p ON p.PRODUCT_ID = v.PRODUCT_ID
       LEFT JOIN HR_EMP_MASTER h ON h.EMPCODE = v.EMPCODE
       LEFT JOIN COMPANY_INFO ci ON ci.COMPC = v.COMPC
       LEFT JOIN COM_LOCATION l ON TO_CHAR(l.COMPC) = v.COMPC AND l.LCODE = v.BRANCH_CODE
       LEFT JOIN MD_MARKET m ON m.MARKET_ID = v.MARKET_ID
      WHERE ${w.sql}
      ORDER BY v.COMPC, h.NAME, v.EMPCODE, v.RECEIVED_AT`,
    w.binds, OBJ,
  )).rows;
  if (!visits.length) return { date: f.date, companies: [] };

  const ids = inList('v', visits.map((v) => v.VISIT_ID));
  const shops = (await connection.execute(
    `SELECT s.SHOP_ID, s.VISIT_ID, s.SEQ, r.NAME AS RETAILER_NAME, s.TYPED_LOCATION, s.NOTE, s.PLACE_NAME,
            s.GPS_MOCKED, s.GPS_LAT, s.GPS_LNG, CASE WHEN s.PHOTO_FILE IS NULL THEN 'N' ELSE 'Y' END AS HAS_PHOTO
       FROM MD_VISIT_SHOP s LEFT JOIN MD_RETAILER r ON r.RETAILER_ID = s.RETAILER_ID
      WHERE s.VISIT_ID IN (${ids.sql}) ORDER BY s.VISIT_ID, s.SEQ`, ids.binds, OBJ,
  )).rows;
  const figures = (await connection.execute(
    `SELECT vb.SHOP_ID, vb.BRAND_ID, vb.QTY, vb.WHOLESALE_PRICE, vb.RETAIL_PRICE, vb.OTHER_BRAND_NAME
       FROM MD_VISIT_BRAND vb JOIN MD_VISIT_SHOP s ON s.SHOP_ID = vb.SHOP_ID
      WHERE s.VISIT_ID IN (${ids.sql})`, ids.binds, OBJ,
  )).rows;
  const reasons = (await connection.execute(
    `SELECT vr.VISIT_ID, r.NAME FROM MD_VISIT_REASON vr JOIN MD_FEEDBACK_REASON r ON r.REASON_ID = vr.REASON_ID
      WHERE vr.VISIT_ID IN (${ids.sql}) ORDER BY r.SORT_ORDER`, ids.binds, OBJ,
  )).rows;
  const productIds = inList('p', [...new Set(visits.map((v) => v.PRODUCT_ID))]);
  const brandCols = (await connection.execute(
    `SELECT BRAND_ID, PRODUCT_ID, NAME, IS_OWN, IS_OTHERS, STATS FROM MD_BRAND
      WHERE PRODUCT_ID IN (${productIds.sql}) ORDER BY SORT_ORDER, NAME`, productIds.binds, OBJ,
  )).rows;

  const usedBrands = new Set(figures.map((x) => x.BRAND_ID));
  const byCompany = new Map();
  for (const v of visits) {
    if (!byCompany.has(v.COMPC)) byCompany.set(v.COMPC, { compc: v.COMPC, name: v.COMPANY_NAME, products: new Set(), employees: new Map() });
    const co = byCompany.get(v.COMPC);
    co.products.add(v.PRODUCT_ID);
    if (!co.employees.has(v.EMPCODE)) {
      co.employees.set(v.EMPCODE, { empcode: v.EMPCODE, name: v.EMP_NAME, branch_name: v.BRANCH_NAME, submissions: 0, feedback: [], shops: [] });
    }
    const e = co.employees.get(v.EMPCODE);
    e.submissions += 1;
    const vr = reasons.filter((r) => r.VISIT_ID === v.VISIT_ID).map((r) => r.NAME);
    if (v.FEEDBACK_TEXT || vr.length) e.feedback.push({ visit_id: v.VISIT_ID, market_name: v.MARKET_NAME, text: v.FEEDBACK_TEXT, reasons: vr });
    for (const s of shops.filter((x) => x.VISIT_ID === v.VISIT_ID)) {
      const fig = figures.filter((x) => x.SHOP_ID === s.SHOP_ID);
      const qtys = fig.map((x) => x.QTY).filter((q) => q !== null);
      e.shops.push({
        visit_id: v.VISIT_ID, shop_id: s.SHOP_ID, received_at: iso(v.RECEIVED_AT),
        market_name: v.MARKET_NAME, retailer_name: s.RETAILER_NAME, typed_location: s.TYPED_LOCATION,
        place_name: s.PLACE_NAME ?? v.PLACE_NAME, note: s.NOTE, has_photo: s.HAS_PHOTO === 'Y',
        // The shop's own fix, else the visit's (where the form was sent from).
        lat: s.GPS_LAT ?? v.GPS_LAT, lng: s.GPS_LAT != null ? s.GPS_LNG : v.GPS_LNG,
        gps_mocked: (s.GPS_MOCKED ?? v.GPS_MOCKED) == null ? null : (s.GPS_MOCKED ?? v.GPS_MOCKED) === 'Y',
        late: v.LATE === 'Y',
        total_qty: qtys.length ? qtys.reduce((a, b) => a + b, 0) : null,
        figures: Object.fromEntries(fig.map((x) => [x.BRAND_ID, {
          qty: x.QTY, wholesale_price: x.WHOLESALE_PRICE, retail_price: x.RETAIL_PRICE, other_brand_name: x.OTHER_BRAND_NAME,
        }])),
      });
    }
  }
  return {
    date: f.date,
    companies: [...byCompany.values()].map((co) => ({
      compc: co.compc, name: co.name,
      // Active brands, plus retired ones that appear in this day's figures.
      brands: brandCols.filter((b) => co.products.has(b.PRODUCT_ID) && (b.STATS === 'A' || usedBrands.has(b.BRAND_ID)))
        .map((b) => ({ brand_id: b.BRAND_ID, name: b.NAME, is_own: b.IS_OWN === 'Y', is_others: b.IS_OTHERS === 'Y' })),
      unit: visits.find((v) => v.COMPC === co.compc)?.UNIT_NAME ?? null,
      employees: [...co.employees.values()],
    })),
  };
});

const priceJoin = (w, extra = '') => `
  FROM MD_VISIT v
  JOIN MD_VISIT_SHOP s ON s.VISIT_ID = v.VISIT_ID
  JOIN MD_VISIT_BRAND vb ON vb.SHOP_ID = s.SHOP_ID
  JOIN MD_BRAND b ON b.BRAND_ID = vb.BRAND_ID
  LEFT JOIN MD_MARKET m ON m.MARKET_ID = v.MARKET_ID
 WHERE ${w.sql} ${extra}`;

/** Average prices per market, day and brand, and each brand's gap to our own brand. */
export const priceComparison = (f, companies) => withConnection(async (connection) => {
  if (!companies.length) return [];
  const w = visitWhere({ ...f, brand_id: undefined, retailer_id: undefined }, companies);
  const extra = [f.retailer_id ? 'AND s.RETAILER_ID = :rid' : '', f.brand_id ? 'AND (vb.BRAND_ID = :bid OR b.IS_OWN = \'Y\')' : ''].join(' ');
  const binds = { ...w.binds, ...(f.retailer_id ? { rid: f.retailer_id } : {}), ...(f.brand_id ? { bid: f.brand_id } : {}) };
  const rows = (await connection.execute(
    `SELECT g.*,
            MAX(CASE WHEN g.IS_OWN = 'Y' THEN g.AVG_WS END) OVER (PARTITION BY g.COMPC, g.MARKET_ID, g.VDATE) AS OWN_WS,
            MAX(CASE WHEN g.IS_OWN = 'Y' THEN g.AVG_RT END) OVER (PARTITION BY g.COMPC, g.MARKET_ID, g.VDATE) AS OWN_RT
       FROM (SELECT v.COMPC, v.MARKET_ID, m.NAME AS MARKET_NAME, TO_CHAR(v.VISIT_DATE, 'YYYY-MM-DD') AS VDATE,
                    b.BRAND_ID, b.NAME AS BRAND_NAME, b.IS_OWN, b.SORT_ORDER,
                    ROUND(AVG(vb.WHOLESALE_PRICE), 2) AS AVG_WS, ROUND(AVG(vb.RETAIL_PRICE), 2) AS AVG_RT,
                    COUNT(vb.WHOLESALE_PRICE) AS N_WS, COUNT(vb.RETAIL_PRICE) AS N_RT
               ${priceJoin(w, extra)}
              GROUP BY v.COMPC, v.MARKET_ID, m.NAME, v.VISIT_DATE, b.BRAND_ID, b.NAME, b.IS_OWN, b.SORT_ORDER) g
      ORDER BY g.VDATE DESC, g.COMPC, g.MARKET_NAME, g.SORT_ORDER`,
    binds, OBJ,
  )).rows;
  const gap = (a, own) => (a == null || own == null ? null : Math.round((a - own) * 100) / 100);
  return rows
    .filter((r) => !f.brand_id || r.BRAND_ID === f.brand_id || r.IS_OWN === 'Y')
    .map((r) => ({
      date: r.VDATE, compc: r.COMPC, market_id: r.MARKET_ID, market_name: r.MARKET_NAME,
      brand_id: r.BRAND_ID, brand_name: r.BRAND_NAME, is_own: r.IS_OWN === 'Y',
      avg_wholesale: r.AVG_WS, avg_retail: r.AVG_RT, wholesale_samples: r.N_WS, retail_samples: r.N_RT,
      own_avg_wholesale: r.OWN_WS, own_avg_retail: r.OWN_RT,
      gap_wholesale: gap(r.AVG_WS, r.OWN_WS), gap_retail: gap(r.AVG_RT, r.OWN_RT),
    }));
});

const PERIOD = { day: 'DD', week: 'IW', month: 'MM' };

/** Average, lowest and highest prices per brand per day / week / month. */
export const priceTrend = (f, companies) => withConnection(async (connection) => {
  if (!companies.length) return [];
  const w = visitWhere({ ...f, brand_id: undefined, retailer_id: undefined }, companies);
  const extra = [f.retailer_id ? 'AND s.RETAILER_ID = :rid' : '', f.brand_id ? 'AND vb.BRAND_ID = :bid' : ''].join(' ');
  const binds = { ...w.binds, ...(f.retailer_id ? { rid: f.retailer_id } : {}), ...(f.brand_id ? { bid: f.brand_id } : {}) };
  const unit = PERIOD[f.period] ?? 'IW';
  const rows = (await connection.execute(
    `SELECT v.COMPC, TO_CHAR(TRUNC(v.VISIT_DATE, '${unit}'), 'YYYY-MM-DD') AS PSTART,
            b.BRAND_ID, b.NAME AS BRAND_NAME, b.IS_OWN, b.SORT_ORDER,
            ROUND(AVG(vb.WHOLESALE_PRICE), 2) AS AVG_WS, MIN(vb.WHOLESALE_PRICE) AS MIN_WS, MAX(vb.WHOLESALE_PRICE) AS MAX_WS,
            ROUND(AVG(vb.RETAIL_PRICE), 2) AS AVG_RT, MIN(vb.RETAIL_PRICE) AS MIN_RT, MAX(vb.RETAIL_PRICE) AS MAX_RT,
            COUNT(vb.WHOLESALE_PRICE) AS N_WS, COUNT(vb.RETAIL_PRICE) AS N_RT
       ${priceJoin(w, extra)}
      GROUP BY v.COMPC, TRUNC(v.VISIT_DATE, '${unit}'), b.BRAND_ID, b.NAME, b.IS_OWN, b.SORT_ORDER
      ORDER BY PSTART, v.COMPC, b.SORT_ORDER`,
    binds, OBJ,
  )).rows;
  return rows.map((r) => ({
    period_start: r.PSTART, period: f.period, compc: r.COMPC, brand_id: r.BRAND_ID, brand_name: r.BRAND_NAME, is_own: r.IS_OWN === 'Y',
    avg_wholesale: r.AVG_WS, min_wholesale: r.MIN_WS, max_wholesale: r.MAX_WS,
    avg_retail: r.AVG_RT, min_retail: r.MIN_RT, max_retail: r.MAX_RT,
    wholesale_samples: r.N_WS, retail_samples: r.N_RT,
  }));
});

/** How often each feedback reason was given, per market. */
export const feedbackSummary = (f, companies) => withConnection(async (connection) => {
  if (!companies.length) return [];
  const w = visitWhere(f, companies);
  const rows = (await connection.execute(
    `SELECT v.COMPC, v.MARKET_ID, m.NAME AS MARKET_NAME, r.REASON_ID, r.NAME AS REASON_NAME, r.SORT_ORDER,
            COUNT(DISTINCT v.VISIT_ID) AS N,
            MAX(t.TOTAL) AS TOTAL_VISITS, MAX(t.WITH_TEXT) AS WITH_TEXT
       FROM MD_VISIT v
       LEFT JOIN MD_MARKET m ON m.MARKET_ID = v.MARKET_ID
       LEFT JOIN MD_VISIT_REASON vr ON vr.VISIT_ID = v.VISIT_ID
       LEFT JOIN MD_FEEDBACK_REASON r ON r.REASON_ID = vr.REASON_ID
       JOIN (SELECT v.COMPC, v.MARKET_ID, COUNT(*) AS TOTAL, COUNT(v.FEEDBACK_TEXT) AS WITH_TEXT
               FROM MD_VISIT v WHERE ${w.sql} GROUP BY v.COMPC, v.MARKET_ID) t
         ON t.COMPC = v.COMPC AND DECODE(t.MARKET_ID, v.MARKET_ID, 1, 0) = 1
      WHERE ${w.sql}
      GROUP BY v.COMPC, v.MARKET_ID, m.NAME, r.REASON_ID, r.NAME, r.SORT_ORDER
      ORDER BY v.COMPC, m.NAME, r.SORT_ORDER`,
    w.binds, OBJ,
  )).rows;
  return rows.map((r) => ({
    compc: r.COMPC, market_id: r.MARKET_ID, market_name: r.MARKET_NAME,
    reason_id: r.REASON_ID, reason_name: r.REASON_NAME, // null reason = visits with no reason picked
    visits: r.N, market_total_visits: r.TOTAL_VISITS, market_visits_with_text: r.WITH_TEXT,
  }));
});

/** Visits and retailers covered per employee per day. */
export const employeeActivity = (f, companies) => withConnection(async (connection) => {
  if (!companies.length) return [];
  const w = visitWhere(f, companies);
  const rows = (await connection.execute(
    `SELECT v.COMPC, v.EMPCODE, h.NAME AS EMP_NAME, TO_CHAR(v.VISIT_DATE, 'YYYY-MM-DD') AS VDATE,
            COUNT(DISTINCT v.VISIT_ID) AS SUBMISSIONS, COUNT(s.SHOP_ID) AS SHOPS,
            COUNT(DISTINCT s.RETAILER_ID) AS RETAILERS, COUNT(DISTINCT v.MARKET_ID) AS MARKETS,
            COUNT(DISTINCT CASE WHEN TRUNC(CAST(v.RECEIVED_AT AS DATE)) > v.VISIT_DATE THEN v.VISIT_ID END) AS LATE,
            MIN(v.RECEIVED_AT) AS FIRST_AT, MAX(v.RECEIVED_AT) AS LAST_AT
       FROM MD_VISIT v
       LEFT JOIN MD_VISIT_SHOP s ON s.VISIT_ID = v.VISIT_ID
       LEFT JOIN HR_EMP_MASTER h ON h.EMPCODE = v.EMPCODE
      WHERE ${w.sql}
      GROUP BY v.COMPC, v.EMPCODE, h.NAME, v.VISIT_DATE
      ORDER BY v.VISIT_DATE DESC, h.NAME`,
    w.binds, OBJ,
  )).rows;
  return rows.map((r) => ({
    date: r.VDATE, compc: r.COMPC, empcode: r.EMPCODE, name: r.EMP_NAME,
    submissions: r.SUBMISSIONS, shops: r.SHOPS, retailers: r.RETAILERS, markets: r.MARKETS,
    late_submissions: r.LATE, first_received_at: iso(r.FIRST_AT), last_received_at: iso(r.LAST_AT),
  }));
});
