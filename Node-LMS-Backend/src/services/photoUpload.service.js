/**
 * Photo attendance uploads — the mobile app's "Upload" tab.
 *
 * Rows live in LMS_PHOTO_UPLOADS (sql/2026-12-13_lms_photo_uploads.sql); the
 * images live on disk under PHOTO_UPLOADS_ROOT, which nothing serves directly.
 * Clients only ever see the generated file name and the row id; the bytes come
 * back through GET /upload/file/:tid after an ownership check.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import oracledb from 'oracledb';

import { getDirectConnection } from '../config/database.js';
import { DOCS_BASE } from './documents.service.js';
import { logger } from '../utils/logger.js';

const OBJ = { outFormat: oracledb.OUT_FORMAT_OBJECT };

export const PHOTO_UPLOADS_ROOT =
  process.env.PHOTO_UPLOADS_ROOT || path.join(DOCS_BASE, 'ATTENDANCE_UPLOADS');

export const ATTENDANCE_TYPES = ['IN', 'OUT', 'VISIT', 'OTHER'];

/** Generated names are the only thing ever joined onto the root. */
const SAFE_NAME = /^[a-f0-9-]{36}\.(jpg|png)$/;

const str = (v, max) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return { ok: true, value: null };
  const n = Number(v);
  return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
};

/**
 * Check and shape the form fields. Returns { error } or { fields }.
 * empcode is NOT read here — the caller takes it from the session token.
 */
export const parseUploadFields = (body = {}) => {
  const type = str(body.attendance_type, 20);
  const attendanceType = type ? type.toUpperCase() : null;
  if (attendanceType && !ATTENDANCE_TYPES.includes(attendanceType)) {
    return { error: `attendance_type must be one of ${ATTENDANCE_TYPES.join(', ')}` };
  }

  const lat = num(body.latitude);
  const lng = num(body.longitude);
  const acc = num(body.accuracy);
  if (!lat.ok || (lat.value !== null && Math.abs(lat.value) > 90)) return { error: 'latitude must be a number between -90 and 90' };
  if (!lng.ok || (lng.value !== null && Math.abs(lng.value) > 180)) return { error: 'longitude must be a number between -180 and 180' };
  if (!acc.ok || (acc.value !== null && acc.value < 0)) return { error: 'accuracy must be a non-negative number' };

  const mobile = str(body.mobile_no, 20);
  if (mobile && !/^\+?[\d\s-]{5,20}$/.test(mobile)) return { error: 'mobile_no is not a valid phone number' };

  return {
    fields: {
      mobile_no: mobile,
      attendance_type: attendanceType,
      latitude: lat.value,
      longitude: lng.value,
      accuracy: acc.value,
      location_name: str(body.location_name, 200),
      address: str(body.address, 500),
      formatted_address: str(body.formatted_address, 500),
      device_type: str(body.device_type, 50),
      device_model: str(body.device_model, 100),
      device_id: str(body.device_id, 200),
      app_version: str(body.app_version, 30),
      client_timestamp: str(body.timestamp_str, 50),
    },
  };
};

/**
 * Write the image, then the row. If the insert fails the file is removed, so a
 * failed upload leaves nothing behind. Returns { tid, filename }.
 */
export const saveUpload = async (empcode, ext, buffer, f) => {
  const filename = `${crypto.randomUUID()}.${ext}`;
  const abs = path.join(PHOTO_UPLOADS_ROOT, filename);
  fs.mkdirSync(PHOTO_UPLOADS_ROOT, { recursive: true });
  fs.writeFileSync(abs, buffer, { flag: 'wx' });

  let connection;
  try {
    connection = await getDirectConnection();
    const r = await connection.execute(
      `INSERT INTO LMS_PHOTO_UPLOADS (
         EMPCODE, MOBILE_NO, SCREENSHOT_FILENAME, ATTENDANCE_TYPE, LATITUDE, LONGITUDE,
         ACCURACY, LOCATION_NAME, ADDRESS, FORMATTED_ADDRESS, DEVICE_TYPE, DEVICE_MODEL,
         DEVICE_ID, APP_VERSION, CLIENT_TIMESTAMP, UPLOAD_TIME)
       VALUES (
         :empcode, :mobile_no, :filename, :attendance_type, :latitude, :longitude,
         :accuracy, :location_name, :address, :formatted_address, :device_type, :device_model,
         :device_id, :app_version, :client_timestamp, SYSDATE)
       RETURNING TID INTO :tid`,
      {
        empcode: String(empcode).slice(0, 30),
        filename,
        ...f,
        tid: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
      { autoCommit: true },
    );
    return { tid: r.outBinds.tid[0], filename };
  } catch (err) {
    try { fs.unlinkSync(abs); } catch { /* already gone */ }
    throw err;
  } finally {
    await connection?.close();
  }
};

/**
 * HR_EMP_MASTER.EMPCODE for a card number — the card the app knows (login's
 * card_no / profile's card_no1, i.e. HR_EMP_MASTER.OLD_EMPCODE). A row whose
 * card matches wins over one whose EMPCODE happens to equal the value. Today
 * the two columns are equal on every row of HRMS and HRMS_YDC; the lookup
 * keeps uploads keyed correctly if the ERP ever renumbers EMPCODE.
 * null when no employee has that card.
 */
export const empcodeForCardNo = async (cardNo) => {
  const c = String(cardNo ?? '').trim();
  if (!c) return null;
  let connection;
  try {
    connection = await getDirectConnection();
    const r = await connection.execute(
      `SELECT EMPCODE FROM (
         SELECT h.EMPCODE, CASE WHEN TO_CHAR(h.OLD_EMPCODE) = :c THEN 0 ELSE 1 END AS PREF
           FROM HR_EMP_MASTER h
          WHERE TO_CHAR(h.OLD_EMPCODE) = :c OR h.EMPCODE = :c
          ORDER BY PREF)
        WHERE ROWNUM = 1`,
      { c },
      OBJ,
    );
    const e = r.rows?.[0]?.EMPCODE;
    return e ? String(e).trim() : null;
  } finally {
    await connection?.close();
  }
};

/** One employee's uploads (by EMPCODE), newest first, at most `limit` rows. */
export const listUploads = async (empcode, limit) => {
  let connection;
  try {
    connection = await getDirectConnection();
    const r = await connection.execute(
      `SELECT TID, EMPCODE, MOBILE_NO, SCREENSHOT_FILENAME, ATTENDANCE_TYPE, LATITUDE, LONGITUDE,
              ACCURACY, LOCATION_NAME, ADDRESS, FORMATTED_ADDRESS, UPLOAD_TIME
         FROM LMS_PHOTO_UPLOADS
        WHERE EMPCODE = :e
        ORDER BY UPLOAD_TIME DESC, TID DESC
        FETCH FIRST :lim ROWS ONLY`,
      { e: String(empcode), lim: limit },
      OBJ,
    );
    return (r.rows ?? []).map((row) => ({
      tid: row.TID,
      empcode: row.EMPCODE,
      mobile_no: row.MOBILE_NO,
      screenshot_filename: row.SCREENSHOT_FILENAME,
      attendance_type: row.ATTENDANCE_TYPE,
      latitude: row.LATITUDE,
      longitude: row.LONGITUDE,
      accuracy: row.ACCURACY ?? null,
      location_name: row.LOCATION_NAME,
      address: row.ADDRESS ?? null,
      formatted_address: row.FORMATTED_ADDRESS,
      upload_time: row.UPLOAD_TIME instanceof Date ? row.UPLOAD_TIME.toISOString() : row.UPLOAD_TIME,
    }));
  } finally {
    await connection?.close();
  }
};

/** { empcode, abs, ext } for an upload whose file is on disk, else null. */
export const getUploadFile = async (tid) => {
  let connection;
  let row;
  try {
    connection = await getDirectConnection();
    const r = await connection.execute(
      `SELECT EMPCODE, SCREENSHOT_FILENAME FROM LMS_PHOTO_UPLOADS WHERE TID = :tid`,
      { tid },
      OBJ,
    );
    row = r.rows?.[0];
  } finally {
    await connection?.close();
  }
  if (!row) return null;
  const name = String(row.SCREENSHOT_FILENAME ?? '');
  if (!SAFE_NAME.test(name)) {
    logger.warn(`[UPLOAD] refusing unexpected stored filename for tid=${tid}`);
    return null;
  }
  const abs = path.join(PHOTO_UPLOADS_ROOT, name);
  if (!fs.existsSync(abs)) return { empcode: row.EMPCODE, abs: null, ext: null };
  return { empcode: row.EMPCODE, abs, ext: name.endsWith('.png') ? 'png' : 'jpg' };
};
