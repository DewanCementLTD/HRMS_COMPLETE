/**
 * Market Data: the mobile side (form lists, submit, photo, own visits) and the
 * visit detail shared with the web portal. Tables: sql/2026-12-24_market_data.sql.
 *
 * The employee always comes from the session token (resolved by
 * marketEmployeeForCard); company = HR_EMP_MASTER.UNIT_ID, branch = LOCATION.
 * Visits are never updated or deleted here (DB triggers refuse it too).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import oracledb from 'oracledb';

import { getDirectConnection } from '../config/database.js';
import { DOCS_BASE } from './documents.service.js';
import { normalizeVisit, hasContent, totalQty, localToday, isRealDate } from './marketRules.js';
import { resolvePendingPlaces } from './placeName.service.js';
import { logger } from '../utils/logger.js';

const OBJ = { outFormat: oracledb.OUT_FORMAT_OBJECT };
export const MARKET_PHOTOS_ROOT = process.env.MARKET_PHOTOS_ROOT || path.join(DOCS_BASE, 'MARKET_PHOTOS');
const SAFE_NAME = /^[a-f0-9-]{36}\.(jpg|png)$/;

const fail = (status, code, message) => ({ error: { status, code, message } });

/** ":p0, :p1 …" plus binds for an IN list. */
export const inList = (prefix, values) => {
  const binds = {};
  const sql = values.map((v, i) => { binds[`${prefix}${i}`] = v; return `:${prefix}${i}`; }).join(', ');
  return { sql, binds };
};

const placeStatus = (s) => ({ P: 'pending', D: 'found', F: 'not_found', N: 'no_gps' }[s] ?? 'no_gps');
const gpsOut = (r) => (r.GPS_LAT == null ? null : {
  latitude: r.GPS_LAT, longitude: r.GPS_LNG, accuracy: r.GPS_ACCURACY,
  captured_at: r.GPS_AT ? new Date(r.GPS_AT).toISOString() : null,
  mocked: r.GPS_MOCKED == null ? null : r.GPS_MOCKED === 'Y',
});
const iso = (d) => (d ? new Date(d).toISOString() : null);

// ── Who is entering ──

/**
 * The employee behind a session card, with what the entry check needs.
 * A rehired employee's active record wins over an old one.
 */
export const marketEmployeeForCard = async (connection, cardNo) => {
  const r = await connection.execute(
    `SELECT EMPCODE, NAME, COMPC, BRANCH, STATUS, MARKET_ENTRY FROM (
       SELECT h.EMPCODE, h.NAME, TO_CHAR(h.UNIT_ID) AS COMPC, h.LOCATION AS BRANCH,
              NVL(h.STATUS, 'A') AS STATUS, NVL(h.MARKET_ENTRY, 'N') AS MARKET_ENTRY
         FROM HR_EMP_MASTER h
        WHERE TO_CHAR(h.OLD_EMPCODE) = :c OR h.EMPCODE = :c
        ORDER BY CASE WHEN NVL(h.STATUS, 'A') = 'A' THEN 0 ELSE 1 END,
                 CASE WHEN TO_CHAR(h.OLD_EMPCODE) = :c THEN 0 ELSE 1 END)
      WHERE ROWNUM = 1`,
    { c: String(cardNo ?? '').trim() }, OBJ,
  );
  const e = r.rows?.[0];
  return e ? {
    empcode: String(e.EMPCODE).trim(), name: e.NAME, compc: e.COMPC, branch: e.BRANCH,
    active: e.STATUS === 'A', market_entry: e.MARKET_ENTRY === 'Y',
  } : null;
};

// ── Form lists (one call, cached on the phone) ──

export const getFormLists = async (emp) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const q = async (sql) => (await connection.execute(sql, { c: emp.compc }, OBJ)).rows;
    const [company] = await q(`SELECT COMPC, DESCR FROM COMPANY_INFO WHERE COMPC = :c`);
    const products = await q(`SELECT PRODUCT_ID, NAME, UNIT_NAME FROM MD_PRODUCT WHERE COMPC = :c AND STATS = 'A' ORDER BY SORT_ORDER, NAME`);
    const brands = await q(`SELECT b.BRAND_ID, b.PRODUCT_ID, b.NAME, b.SORT_ORDER, b.IS_OWN, b.IS_OTHERS
                              FROM MD_BRAND b JOIN MD_PRODUCT p ON p.PRODUCT_ID = b.PRODUCT_ID AND p.STATS = 'A'
                             WHERE b.COMPC = :c AND b.STATS = 'A' ORDER BY b.SORT_ORDER, b.NAME`);
    const markets = await q(`SELECT MARKET_ID, NAME, CITY_NAME FROM MD_MARKET WHERE COMPC = :c AND STATS = 'A' ORDER BY SORT_ORDER, NAME`);
    const retailers = await q(`SELECT r.RETAILER_ID, r.MARKET_ID, r.NAME, r.CONTACT_NO, r.ADDRESS
                                 FROM MD_RETAILER r JOIN MD_MARKET m ON m.MARKET_ID = r.MARKET_ID AND m.STATS = 'A'
                                WHERE r.COMPC = :c AND r.STATS = 'A' ORDER BY r.SORT_ORDER, r.NAME`);
    const reasons = await q(`SELECT REASON_ID, NAME FROM MD_FEEDBACK_REASON WHERE COMPC = :c AND STATS = 'A' ORDER BY SORT_ORDER, NAME`);
    return {
      enabled: true,
      server_date: localToday(),
      employee: { empcode: emp.empcode, name: emp.name },
      company: { compc: emp.compc, name: company?.DESCR ?? null },
      products: products.map((p) => ({ product_id: p.PRODUCT_ID, name: p.NAME, unit: p.UNIT_NAME })),
      brands: brands.map((b) => ({
        brand_id: b.BRAND_ID, product_id: b.PRODUCT_ID, name: b.NAME, sort_order: b.SORT_ORDER,
        is_own: b.IS_OWN === 'Y', is_others: b.IS_OTHERS === 'Y',
      })),
      markets: markets.map((m) => ({ market_id: m.MARKET_ID, name: m.NAME, city: m.CITY_NAME })),
      retailers: retailers.map((r) => ({
        retailer_id: r.RETAILER_ID, market_id: r.MARKET_ID, name: r.NAME, contact_no: r.CONTACT_NO, address: r.ADDRESS,
      })),
      feedback_reasons: reasons.map((r) => ({ reason_id: r.REASON_ID, name: r.NAME })),
    };
  } finally {
    await connection?.close();
  }
};

// ── Submit ──

const submitResult = async (connection, visitId, duplicate) => {
  const v = (await connection.execute(
    `SELECT VISIT_ID, CLIENT_REF, TO_CHAR(VISIT_DATE, 'YYYY-MM-DD') AS VISIT_DATE, RECEIVED_AT, MARKET_ID
       FROM MD_VISIT WHERE VISIT_ID = :id`, { id: visitId }, OBJ,
  )).rows[0];
  const shops = (await connection.execute(
    `SELECT LINE_REF, SHOP_ID, RETAILER_ID FROM MD_VISIT_SHOP WHERE VISIT_ID = :id ORDER BY SEQ`, { id: visitId }, OBJ,
  )).rows;
  return {
    visit_id: v.VISIT_ID, client_ref: v.CLIENT_REF, visit_date: v.VISIT_DATE,
    received_at: iso(v.RECEIVED_AT), duplicate, market_id: v.MARKET_ID ?? null,
    shops: shops.map((s) => ({ line_id: s.LINE_REF, shop_id: s.SHOP_ID, retailer_id: s.RETAILER_ID ?? null })),
  };
};

const findByRef = async (connection, empcode, ref) =>
  (await connection.execute(
    `SELECT VISIT_ID FROM MD_VISIT WHERE EMPCODE = :e AND CLIENT_REF = :r`, { e: empcode, r: ref }, OBJ,
  )).rows[0]?.VISIT_ID ?? null;

/** ids of `table` among `ids` that belong to the company (and extra condition). */
const ownedIds = async (connection, table, key, ids, compc, extra = '', extraBinds = {}) => {
  if (!ids.length) return new Set();
  const { sql, binds } = inList('i', ids);
  const rows = (await connection.execute(
    `SELECT ${key} AS ID FROM ${table} WHERE ${key} IN (${sql}) AND COMPC = :c ${extra}`,
    { ...binds, c: compc, ...extraBinds }, OBJ,
  )).rows;
  return new Set(rows.map((r) => r.ID));
};

/**
 * Id of the market / retailer with this name (case and extra spaces ignored),
 * adding it when there is none. Runs inside the visit's transaction, so a
 * visit that fails adds nothing. An inactive match is reused, not revived.
 */
// extra: { COLUMN: value } saved on a new row; on an existing row it only fills blanks.
const findOrAdd = async (connection, kind, name, emp, marketId = null, extra = {}) => {
  const ex = Object.entries(extra).filter(([, val]) => val != null);
  const exBinds = Object.fromEntries(ex.map(([col, val]) => [`x_${col}`, val]));
  const t = kind === 'market'
    ? { table: 'MD_MARKET', key: 'MARKET_ID', scope: 'COMPC = :c', binds: { c: emp.compc }, cols: 'COMPC', vals: ':c' }
    : { table: 'MD_RETAILER', key: 'RETAILER_ID', scope: 'MARKET_ID = :m', binds: { m: marketId }, cols: 'COMPC, MARKET_ID', vals: ':c, :m' };
  const find = async () => (await connection.execute(
    `SELECT ${t.key} AS ID FROM ${t.table} WHERE ${t.scope} AND UPPER(NAME) = UPPER(:n)`,
    { ...t.binds, n: name }, OBJ,
  )).rows[0]?.ID ?? null;
  const found = await find();
  if (found != null) {
    if (ex.length) {
      await connection.execute(
        `UPDATE ${t.table} SET ${ex.map(([col]) => `${col} = NVL(${col}, :x_${col})`).join(', ')} WHERE ${t.key} = :id`,
        { ...exBinds, id: found },
      );
    }
    return found;
  }
  try {
    const r = await connection.execute(
      `INSERT INTO ${t.table} (${t.cols}, NAME, ${ex.map(([col]) => `${col}, `).join('')}SORT_ORDER, CREATED_BY)
       VALUES (${t.vals}, :n, ${ex.map(([col]) => `:x_${col}, `).join('')} (SELECT NVL(MAX(SORT_ORDER), 0) + 10 FROM ${t.table} WHERE ${t.scope}), :cby)
       RETURNING ${t.key} INTO :out_id`,
      { c: emp.compc, ...t.binds, ...exBinds, n: name, cby: emp.empcode, out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } },
    );
    return r.outBinds.out_id[0];
  } catch (err) {
    // Someone added the same name a moment ago: use theirs.
    if (err.errorNum === 1) { const again = await find(); if (again != null) return again; }
    throw err;
  }
};

const gpsBinds = (g, prefix = '') => ({
  [`${prefix}lat`]: g?.latitude ?? null,
  [`${prefix}lng`]: g?.longitude ?? null,
  [`${prefix}acc`]: g?.accuracy ?? null,
  [`${prefix}gat`]: g?.captured_at ?? null,
  [`${prefix}mock`]: g?.mocked == null ? null : (g.mocked ? 'Y' : 'N'),
  [`${prefix}pst`]: g ? 'P' : 'N',
});

/**
 * Save one visit, all of it or nothing. The same client_ref again returns the
 * first result (duplicate: true) and saves nothing.
 * Returns { result, created } or { error: {status, code, message} }.
 */
export const submitVisit = async (emp, input) => {
  const nv = normalizeVisit(input);
  if (!isRealDate(nv.visit_date)) return fail(422, 'INVALID_DATE', 'visit_date is not a real date');
  if (nv.visit_date > localToday()) return fail(422, 'FUTURE_DATE', 'visit_date cannot be in the future');

  let connection;
  try {
    connection = await getDirectConnection();
    const existing = await findByRef(connection, emp.empcode, nv.client_ref);
    if (existing) return { result: await submitResult(connection, existing, true), created: false };

    if (!hasContent(nv)) return fail(422, 'EMPTY_VISIT', 'Nothing was entered. Fill at least one price, quantity, note or feedback.');

    // Product: the one sent, or the company's only active product.
    let productId = nv.product_id;
    if (productId == null) {
      const p = (await connection.execute(
        `SELECT PRODUCT_ID FROM MD_PRODUCT WHERE COMPC = :c AND STATS = 'A'`, { c: emp.compc }, OBJ,
      )).rows;
      if (p.length !== 1) return fail(422, 'PRODUCT_REQUIRED', 'Choose the product for this visit');
      productId = p[0].PRODUCT_ID;
    } else if (!(await ownedIds(connection, 'MD_PRODUCT', 'PRODUCT_ID', [productId], emp.compc)).size) {
      return fail(422, 'UNKNOWN_PRODUCT', 'That product is not in your company');
    }

    // Everything referenced must belong to the employee's company. Inactive
    // items are accepted: a draft may have been filled before one was retired.
    const bad = (what) => fail(422, 'UNKNOWN_ITEM', `That ${what} is not in your company's list`);
    if (nv.market_id != null && !(await ownedIds(connection, 'MD_MARKET', 'MARKET_ID', [nv.market_id], emp.compc)).size) return bad('market');
    const retailerIds = [...new Set(nv.shops.map((s) => s.retailer_id).filter((x) => x != null))];
    if ((await ownedIds(connection, 'MD_RETAILER', 'RETAILER_ID', retailerIds, emp.compc)).size !== retailerIds.length) return bad('retailer');
    if ((await ownedIds(connection, 'MD_FEEDBACK_REASON', 'REASON_ID', nv.reason_ids, emp.compc)).size !== nv.reason_ids.length) return bad('feedback reason');
    const brandIds = [...new Set(nv.shops.flatMap((s) => s.brands.map((b) => b.brand_id)))];
    if ((await ownedIds(connection, 'MD_BRAND', 'BRAND_ID', brandIds, emp.compc, 'AND PRODUCT_ID = :pid', { pid: productId })).size !== brandIds.length) return bad('brand');

    // New market / traders typed on the phone (schema: never with an id; a new trader needs a market).
    const marketId = nv.new_market_name ? await findOrAdd(connection, 'market', nv.new_market_name, emp, null, { CITY_NAME: nv.new_market_city }) : nv.market_id;
    for (const s of nv.shops) {
      if (s.new_retailer_name) s.retailer_id = await findOrAdd(connection, 'retailer', s.new_retailer_name, emp, marketId, { CONTACT_NO: s.new_retailer_contact_no, ADDRESS: s.new_retailer_address });
    }

    const ins = await connection.execute(
      `INSERT INTO MD_VISIT (CLIENT_REF, EMPCODE, COMPC, BRANCH_CODE, PRODUCT_ID, MARKET_ID, VISIT_DATE,
                             FEEDBACK_TEXT, GPS_LAT, GPS_LNG, GPS_ACCURACY, GPS_AT, GPS_MOCKED, PLACE_STATUS, APP_VERSION)
       VALUES (:ref, :emp, :c, :br, :pid, :mid, TO_DATE(:vd, 'YYYY-MM-DD'),
               :fb, :lat, :lng, :acc, :gat, :mock, :pst, :appv)
       RETURNING VISIT_ID INTO :out_id`,
      {
        ref: nv.client_ref, emp: emp.empcode, c: emp.compc, br: emp.branch ?? null, pid: productId,
        mid: marketId, vd: nv.visit_date, fb: nv.feedback_text, appv: nv.app_version,
        ...gpsBinds(nv.gps),
        out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
    );
    const visitId = ins.outBinds.out_id[0];

    for (const rid of nv.reason_ids) {
      await connection.execute(`INSERT INTO MD_VISIT_REASON (VISIT_ID, REASON_ID) VALUES (:v, :r)`, { v: visitId, r: rid });
    }
    for (const [seq, s] of nv.shops.entries()) {
      const shopIns = await connection.execute(
        `INSERT INTO MD_VISIT_SHOP (VISIT_ID, LINE_REF, SEQ, RETAILER_ID, TYPED_LOCATION, NOTE,
                                    GPS_LAT, GPS_LNG, GPS_ACCURACY, GPS_AT, GPS_MOCKED, PLACE_STATUS)
         VALUES (:v, :line, :seq, :rid, :loc, :note, :lat, :lng, :acc, :gat, :mock, :pst)
         RETURNING SHOP_ID INTO :out_id`,
        {
          v: visitId, line: s.line_id, seq: seq + 1, rid: s.retailer_id, loc: s.typed_location, note: s.note,
          ...gpsBinds(s.gps),
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        },
      );
      const shopId = shopIns.outBinds.out_id[0];
      for (const b of s.brands) {
        await connection.execute(
          `INSERT INTO MD_VISIT_BRAND (SHOP_ID, BRAND_ID, QTY, WHOLESALE_PRICE, RETAIL_PRICE, OTHER_BRAND_NAME)
           VALUES (:s, :b, :q, :w, :r, :o)`,
          { s: shopId, b: b.brand_id, q: b.qty, w: b.wholesale_price, r: b.retail_price, o: b.other_brand_name },
        );
      }
    }
    await connection.commit();

    const result = await submitResult(connection, visitId, false);
    if (nv.gps || nv.shops.some((s) => s.gps)) resolvePendingPlaces().catch(() => {});
    return { result, created: true };
  } catch (err) {
    try { await connection?.rollback(); } catch { /* ignore */ }
    // Two copies of one visit arriving at once: the second hits the unique key.
    if (err.errorNum === 1 && /MD_VISIT_REF_UQ/i.test(err.message) && connection) {
      const id = await findByRef(connection, emp.empcode, nv.client_ref);
      if (id) return { result: await submitResult(connection, id, true), created: false };
    }
    throw err;
  } finally {
    await connection?.close();
  }
};

// ── Shop photo ──

/**
 * Attach the first photo to one shop of the employee's own visit. A photo that
 * is already there is kept (retries are answered with it, duplicate: true).
 */
export const saveShopPhoto = async (emp, clientRef, lineId, ext, buffer) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const shop = (await connection.execute(
      `SELECT s.SHOP_ID, s.PHOTO_FILE FROM MD_VISIT_SHOP s JOIN MD_VISIT v ON v.VISIT_ID = s.VISIT_ID
        WHERE v.EMPCODE = :e AND v.CLIENT_REF = :r AND s.LINE_REF = :l`,
      { e: emp.empcode, r: clientRef, l: lineId }, OBJ,
    )).rows[0];
    if (!shop) return fail(404, 'SHOP_NOT_FOUND', 'No submitted visit has that shop. Submit the visit first.');
    if (shop.PHOTO_FILE) return { result: { shop_id: shop.SHOP_ID, has_photo: true, duplicate: true } };

    const filename = `${crypto.randomUUID()}.${ext}`;
    const abs = path.join(MARKET_PHOTOS_ROOT, filename);
    fs.mkdirSync(MARKET_PHOTOS_ROOT, { recursive: true });
    fs.writeFileSync(abs, buffer, { flag: 'wx' });
    try {
      const u = await connection.execute(
        `UPDATE MD_VISIT_SHOP SET PHOTO_FILE = :f, PHOTO_AT = SYSTIMESTAMP WHERE SHOP_ID = :id AND PHOTO_FILE IS NULL`,
        { f: filename, id: shop.SHOP_ID }, { autoCommit: true },
      );
      if (!u.rowsAffected) fs.rmSync(abs, { force: true }); // another retry won the race
      return { result: { shop_id: shop.SHOP_ID, has_photo: true, duplicate: !u.rowsAffected } };
    } catch (err) {
      fs.rmSync(abs, { force: true });
      throw err;
    }
  } finally {
    await connection?.close();
  }
};

/** Absolute path of a shop's photo, or null. Caller has already checked access. */
export const shopPhotoPath = (filename) =>
  filename && SAFE_NAME.test(filename) ? path.join(MARKET_PHOTOS_ROOT, filename) : null;

// ── Visit list and detail ──

export const listOwnVisits = async (emp, page, limit) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const rows = (await connection.execute(
      `SELECT v.VISIT_ID, v.CLIENT_REF, TO_CHAR(v.VISIT_DATE, 'YYYY-MM-DD') AS VISIT_DATE, v.RECEIVED_AT,
              v.MARKET_ID, m.NAME AS MARKET_NAME, v.PLACE_NAME, v.PLACE_STATUS,
              (SELECT COUNT(*) FROM MD_VISIT_SHOP s WHERE s.VISIT_ID = v.VISIT_ID) AS SHOPS,
              (SELECT COUNT(*) FROM MD_VISIT_SHOP s WHERE s.VISIT_ID = v.VISIT_ID AND s.PHOTO_FILE IS NOT NULL) AS PHOTOS
         FROM MD_VISIT v LEFT JOIN MD_MARKET m ON m.MARKET_ID = v.MARKET_ID
        WHERE v.EMPCODE = :e
        ORDER BY v.VISIT_DATE DESC, v.VISIT_ID DESC
        OFFSET :o ROWS FETCH NEXT :n ROWS ONLY`,
      { e: emp.empcode, o: (page - 1) * limit, n: limit + 1 }, OBJ,
    )).rows;
    return {
      page, limit, has_more: rows.length > limit,
      visits: rows.slice(0, limit).map((r) => ({
        visit_id: r.VISIT_ID, client_ref: r.CLIENT_REF, visit_date: r.VISIT_DATE, received_at: iso(r.RECEIVED_AT),
        market: r.MARKET_ID == null ? null : { market_id: r.MARKET_ID, name: r.MARKET_NAME },
        place_name: r.PLACE_NAME, place_status: placeStatus(r.PLACE_STATUS),
        shops_count: r.SHOPS, photos_count: r.PHOTOS,
      })),
    };
  } finally {
    await connection?.close();
  }
};

/**
 * Full detail of one visit, or null when it is not visible in this scope:
 * { empcode } for the app (own visits only) or { companies } for the web.
 */
export const getVisitDetail = async (connection, visitId, scope) => {
  const binds = { id: visitId };
  let where = '';
  if (scope.empcode) { where = 'AND v.EMPCODE = :e'; binds.e = scope.empcode; }
  else {
    if (!scope.companies?.length) return null;
    const l = inList('c', scope.companies);
    where = `AND v.COMPC IN (${l.sql})`;
    Object.assign(binds, l.binds);
  }
  const v = (await connection.execute(
    `SELECT v.*, TO_CHAR(v.VISIT_DATE, 'YYYY-MM-DD') AS VDATE, h.NAME AS EMP_NAME, ci.DESCR AS COMPANY_NAME,
            l.DESCR AS BRANCH_NAME, p.NAME AS PRODUCT_NAME, p.UNIT_NAME, m.NAME AS MARKET_NAME, m.CITY_NAME
       FROM MD_VISIT v
       JOIN MD_PRODUCT p ON p.PRODUCT_ID = v.PRODUCT_ID
       LEFT JOIN MD_MARKET m ON m.MARKET_ID = v.MARKET_ID
       LEFT JOIN HR_EMP_MASTER h ON h.EMPCODE = v.EMPCODE
       LEFT JOIN COMPANY_INFO ci ON ci.COMPC = v.COMPC
       LEFT JOIN COM_LOCATION l ON TO_CHAR(l.COMPC) = v.COMPC AND l.LCODE = v.BRANCH_CODE
      WHERE v.VISIT_ID = :id ${where}`,
    binds, OBJ,
  )).rows[0];
  if (!v) return null;

  const reasons = (await connection.execute(
    `SELECT r.REASON_ID, r.NAME FROM MD_VISIT_REASON vr JOIN MD_FEEDBACK_REASON r ON r.REASON_ID = vr.REASON_ID
      WHERE vr.VISIT_ID = :id ORDER BY r.SORT_ORDER, r.NAME`, { id: visitId }, OBJ,
  )).rows;
  const shops = (await connection.execute(
    `SELECT s.*, r.NAME AS RETAILER_NAME FROM MD_VISIT_SHOP s LEFT JOIN MD_RETAILER r ON r.RETAILER_ID = s.RETAILER_ID
      WHERE s.VISIT_ID = :id ORDER BY s.SEQ`, { id: visitId }, OBJ,
  )).rows;
  const brandRows = (await connection.execute(
    `SELECT vb.*, b.NAME, b.IS_OWN, b.IS_OTHERS FROM MD_VISIT_BRAND vb
       JOIN MD_VISIT_SHOP s ON s.SHOP_ID = vb.SHOP_ID JOIN MD_BRAND b ON b.BRAND_ID = vb.BRAND_ID
      WHERE s.VISIT_ID = :id ORDER BY b.SORT_ORDER, b.NAME`, { id: visitId }, OBJ,
  )).rows;

  return {
    visit_id: v.VISIT_ID, client_ref: v.CLIENT_REF, visit_date: v.VDATE, received_at: iso(v.RECEIVED_AT),
    employee: { empcode: v.EMPCODE, name: v.EMP_NAME },
    company: { compc: v.COMPC, name: v.COMPANY_NAME },
    branch: v.BRANCH_CODE == null ? null : { code: v.BRANCH_CODE, name: v.BRANCH_NAME },
    product: { product_id: v.PRODUCT_ID, name: v.PRODUCT_NAME, unit: v.UNIT_NAME },
    market: v.MARKET_ID == null ? null : { market_id: v.MARKET_ID, name: v.MARKET_NAME, city: v.CITY_NAME },
    feedback_text: v.FEEDBACK_TEXT,
    feedback_reasons: reasons.map((r) => ({ reason_id: r.REASON_ID, name: r.NAME })),
    gps: gpsOut(v), place_name: v.PLACE_NAME, place_status: placeStatus(v.PLACE_STATUS),
    app_version: v.APP_VERSION,
    shops: shops.map((s) => {
      const brands = brandRows.filter((b) => b.SHOP_ID === s.SHOP_ID).map((b) => ({
        brand_id: b.BRAND_ID, name: b.NAME, is_own: b.IS_OWN === 'Y', is_others: b.IS_OTHERS === 'Y',
        qty: b.QTY, wholesale_price: b.WHOLESALE_PRICE, retail_price: b.RETAIL_PRICE, other_brand_name: b.OTHER_BRAND_NAME,
      }));
      return {
        shop_id: s.SHOP_ID, line_id: s.LINE_REF,
        retailer: s.RETAILER_ID == null ? null : { retailer_id: s.RETAILER_ID, name: s.RETAILER_NAME },
        typed_location: s.TYPED_LOCATION, note: s.NOTE,
        gps: gpsOut(s), place_name: s.PLACE_NAME, place_status: placeStatus(s.PLACE_STATUS),
        has_photo: !!s.PHOTO_FILE,
        total_qty: totalQty(brands), brands,
      };
    }),
  };
};

/** The app's own visit detail. */
export const getOwnVisit = async (emp, visitId) => {
  let connection;
  try {
    connection = await getDirectConnection();
    return await getVisitDetail(connection, visitId, { empcode: emp.empcode });
  } finally {
    await connection?.close();
  }
};

export const logPhotoMissing = (abs) => logger.warn(`[MARKET] photo file missing on disk: ${abs}`);
