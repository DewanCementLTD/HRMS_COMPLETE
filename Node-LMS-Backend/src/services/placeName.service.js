/**
 * Place names for market visits, from GPS coordinates.
 *
 * Same lookup the web already uses (LocationPanel.tsx): OpenStreetMap
 * Nominatim reverse, zoom 16, same label. Done on the server so visits filled
 * offline get a name when they arrive. Nominatim's public service allows about
 * one request a second and asks for an identifying User-Agent, so calls are
 * queued one at a time and answers are remembered per ~10 m square.
 *
 * Visits waiting for a name (PLACE_STATUS 'P') are retried by a timer; a
 * failure never blocks or changes the visit itself.
 */
import oracledb from 'oracledb';
import { getDirectConnection } from '../config/database.js';
import { labelFromNominatim } from './marketRules.js';
import { logger } from '../utils/logger.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse';
const MAX_TRIES = 20;
const RETRY_EVERY_MS = 10 * 60 * 1000;
const OBJ = { outFormat: oracledb.OUT_FORMAT_OBJECT };

const cache = new Map();
const CACHE_MAX = 5000;
let queue = Promise.resolve();
let lastCall = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One call at a time, at least 1.1 s apart. */
const throttled = (fn) => {
  const run = queue.then(async () => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
};

/**
 * The place name for a point. null = the service has no name for it.
 * Throws when the service cannot be reached, so the caller can retry later.
 */
export const lookupPlaceName = async (lat, lng) => {
  const key = `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;
  if (cache.has(key)) return cache.get(key);
  const label = await throttled(async () => {
    const res = await fetch(`${NOMINATIM}?format=json&lat=${lat}&lon=${lng}&zoom=16`, {
      headers: { 'User-Agent': 'HRMS-MarketData/1.0', 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`place-name service answered ${res.status}`);
    return labelFromNominatim(await res.json());
  });
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, label);
  return label;
};

/** For the app's review screen: the name, or null if it cannot be found now. */
export const placeNameOrNull = async (lat, lng) => {
  try {
    return await lookupPlaceName(lat, lng);
  } catch (err) {
    logger.warn(`[MARKET] place name lookup failed: ${err.message}`);
    return null;
  }
};

let running = false;
let again = false; // a visit arrived during a pass: run once more after it

/** Fill in names for visits and shops still waiting. Safe to call often. */
export const resolvePendingPlaces = async (limit = 30) => {
  if (running) { again = true; return; }
  running = true;
  let connection;
  try {
    connection = await getDirectConnection();
    for (const [table, key] of [['MD_VISIT', 'VISIT_ID'], ['MD_VISIT_SHOP', 'SHOP_ID']]) {
      const rows = (await connection.execute(
        `SELECT ${key} AS ID, GPS_LAT, GPS_LNG, PLACE_TRIES FROM ${table}
          WHERE PLACE_STATUS = 'P' ORDER BY ${key} FETCH FIRST :n ROWS ONLY`,
        { n: limit }, OBJ,
      )).rows;
      for (const r of rows) {
        let name;
        try {
          name = await lookupPlaceName(r.GPS_LAT, r.GPS_LNG);
        } catch (err) {
          const giveUp = r.PLACE_TRIES + 1 >= MAX_TRIES;
          await connection.execute(
            `UPDATE ${table} SET PLACE_TRIES = PLACE_TRIES + 1, PLACE_STATUS = :st WHERE ${key} = :id`,
            { st: giveUp ? 'F' : 'P', id: r.ID }, { autoCommit: true },
          );
          logger.warn(`[MARKET] place name for ${table} ${r.ID} failed (try ${r.PLACE_TRIES + 1}): ${err.message}`);
          if (!giveUp) return; // service unreachable: stop this pass, the timer tries again
          continue;
        }
        await connection.execute(
          `UPDATE ${table} SET PLACE_NAME = :nm, PLACE_STATUS = :st, PLACE_TRIES = PLACE_TRIES + 1 WHERE ${key} = :id`,
          { nm: name, st: name ? 'D' : 'F', id: r.ID }, { autoCommit: true },
        );
      }
    }
  } catch (err) {
    logger.warn({ err }, '[MARKET] place name pass failed');
  } finally {
    running = false;
    await connection?.close();
    if (again) { again = false; setImmediate(() => { resolvePendingPlaces().catch(() => {}); }); }
  }
};

let timer = null;
export const startPlaceNameSchedule = () => {
  if (timer) return;
  setTimeout(() => { resolvePendingPlaces().catch(() => {}); }, 60 * 1000).unref();
  timer = setInterval(() => { resolvePendingPlaces().catch(() => {}); }, RETRY_EVERY_MS);
  timer.unref();
};
