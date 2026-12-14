// HTTP smoke test for the mobile feature routes (profile photo, emergency
// contact, NIC expiry, leave types, attendance flags, my location history,
// photo attendance uploads), against a RUNNING server.
//
//   cd Node-LMS-Backend
//   set DOTENV_CONFIG_PATH=.env.ydc   (the server's env: tokens are minted with its secret)
//   node scripts/mobile_features_smoke_test.mjs --base http://127.0.0.1:8013 --card 100002.1 --other 100195.1
//
// Read-only by default: every check that would write (photo upload/delete,
// emergency contact save, upload rows) is skipped unless --write is given.
// --write-uploads runs only the /upload write checks, then deletes the rows
// and image files it created (the photo and emergency-contact writes are not
// undone by --write, so do not point that at real employees).
// --compare <url> also fetches the read routes from another server (e.g. the
// build before this change) and checks every field it returns is identical.
import 'dotenv/config';
import { issueEmployeeToken } from '../src/services/employeeSession.service.js';
import fs from 'node:fs';
import path from 'node:path';
import { empcodeForCardNo, PHOTO_UPLOADS_ROOT } from '../src/services/photoUpload.service.js';
import { closePool, getDirectConnection } from '../src/config/database.js';

const arg = (name, dflt = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const has = (name) => process.argv.includes(`--${name}`);

const BASE = arg('base', `http://127.0.0.1:${process.env.PORT || 8003}`).replace(/\/+$/, '');
const CARD = arg('card', '100002.1');
const OTHER = arg('other', '100195.1');
const COMPARE = arg('compare');
const WRITE = has('write');
const WRITE_UPLOADS = WRITE || has('write-uploads');
const createdTids = [];
const FROM = arg('from', '2026-11-01');
const TO = arg('to', '2026-11-30');

const token = issueEmployeeToken(CARD);
const otherToken = issueEmployeeToken(OTHER);
const auth = (t) => (t ? { Authorization: `Bearer ${t}` } : {});

let failures = 0;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? `  — ${extra}` : ''}`);
  if (!cond) failures++;
};

const call = async (method, path, { t, json, form, base = BASE } = {}) => {
  const headers = { ...auth(t) };
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const r = await fetch(`${base}${path}`, { method, headers, body });
  const type = r.headers.get('content-type') || '';
  const data = type.includes('json') ? await r.json().catch(() => null) : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data, type };
};

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1), Buffer.from([0xff, 0xd9])]);
const imageForm = (buf, type = 'image/jpeg', name = 'p.jpg', fields = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  f.append('file', new Blob([buf], { type }), name);
  return f;
};
const C = encodeURIComponent(CARD);
const O = encodeURIComponent(OTHER);

console.log(`Server ${BASE}  card ${CARD}  other ${OTHER}  ${WRITE ? '(WRITE)' : WRITE_UPLOADS ? '(upload writes, cleaned up)' : '(read-only)'}\n`);

// ── 1. Profile photo ────────────────────────────────────────────────
console.log('# 1. profile photo');
check('POST my-photo without token → 401', (await call('POST', `/documents/my-photo?card_no=${C}`, { form: imageForm(JPEG) })).status === 401);
check('DELETE my-photo without token → 401', (await call('DELETE', `/documents/my-photo?card_no=${C}`)).status === 401);
check("POST my-photo for another card → 403", (await call('POST', `/documents/my-photo?card_no=${O}`, { t: token, form: imageForm(JPEG) })).status === 403);
check("DELETE my-photo for another card → 403", (await call('DELETE', `/documents/my-photo?card_no=${O}`, { t: token })).status === 403);
check('POST my-photo with no file → 400', (await call('POST', `/documents/my-photo?card_no=${C}`, { t: token, form: new FormData() })).status === 400);
check('POST my-photo GIF renamed .jpg → 415', (await call('POST', `/documents/my-photo?card_no=${C}`, { t: token, form: imageForm(Buffer.from('GIF89a' + 'x'.repeat(100)), 'image/jpeg') })).status === 415);
check('POST my-photo PDF → 415', (await call('POST', `/documents/my-photo?card_no=${C}`, { t: token, form: imageForm(Buffer.from('%PDF-1.7 xxx'), 'application/pdf', 'a.pdf') })).status === 415);
check('POST my-photo 6 MB → 413', (await call('POST', `/documents/my-photo?card_no=${C}`, { t: token, form: imageForm(Buffer.concat([JPEG, Buffer.alloc(6 * 1024 * 1024)])) })).status === 413);

if (WRITE) {
  const up = await call('POST', `/documents/my-photo?card_no=${C}`, { t: token, form: imageForm(JPEG) });
  check('POST my-photo JPEG → 200 success + url with ?v=', up.status === 200 && up.data?.success === true && /\/auth\/profile-picture\/.+\?v=\d+$/.test(up.data?.profile_picture_url ?? ''), JSON.stringify(up.data));
  const pic = await call('GET', `/auth/profile-picture/${C}`);
  check('GET profile-picture serves the new bytes', pic.status === 200 && Buffer.compare(pic.data, JPEG) === 0);
  const prof = await call('GET', `/auth/profile/${C}`, { t: token });
  check('profile.profile_picture_url has ?v=', /\?v=\d+$/.test(prof.data?.profile_picture_url ?? ''));
  const del = await call('DELETE', `/documents/my-photo?card_no=${C}`, { t: token });
  check('DELETE my-photo → 200 success', del.status === 200 && del.data?.success === true);
  check('GET profile-picture after delete → 404', (await call('GET', `/auth/profile-picture/${C}`)).status === 404);
  const prof2 = await call('GET', `/auth/profile/${C}`, { t: token });
  check('profile.profile_picture_url null after delete', prof2.data?.profile_picture_url === null);
}

// ── 2. Emergency contact ────────────────────────────────────────────
console.log('\n# 2. emergency contact');
const ecPath = (c) => `/auth/profile/emergency-contact/${c}`;
check('save for another card with a token → 403', (await call('POST', ecPath(O), { t: token, json: { name: 'X', relation: 'Y', phone: '03001234567' } })).status === 403);
check('empty name → 400', (await call('POST', ecPath(C), { t: token, json: { name: '', relation: 'Father', phone: '03001234567' } })).status === 400);
check('6-digit phone → 400', (await call('POST', ecPath(C), { t: token, json: { name: 'A', relation: 'Father', phone: '123456' } })).status === 400);
check('16-digit phone → 400', (await call('POST', ecPath(C), { t: token, json: { name: 'A', relation: 'Father', phone: '+1234567890123456' } })).status === 400);
check('alias /auth/emergency-contact validates the same', (await call('POST', `/auth/emergency-contact/${C}`, { t: token, json: { name: 'A', phone: 'abc' } })).status === 400);
if (WRITE) {
  const s = await call('POST', ecPath(C), { t: token, json: { name: 'Smoke Test', relationship: 'Brother', relation: 'Ignored', phone: '+923001234567' } });
  check('save (relationship + E.164) → 200 success', s.status === 200 && s.data?.success === true, JSON.stringify(s.data));
  const p = await call('GET', `/auth/profile/${C}`, { t: token });
  const ec = p.data?.emergency_contact;
  check('profile.emergency_contact reflects the save', ec?.name === 'Smoke Test' && ec?.relationship === 'Brother' && ec?.phone === '+923001234567', JSON.stringify(ec));
  const old = await call('POST', ecPath(C), { t: token, json: { name: 'Smoke Test', relation: 'Father', phone: '03001234567' } });
  check('older build (relation only, local phone) → 200', old.status === 200);
}

// ── 3. Profile fields ───────────────────────────────────────────────
console.log('\n# 3. profile');
const prof = await call('GET', `/auth/profile/${C}`, { t: token });
check('GET profile own card → 200', prof.status === 200);
check('profile has nic_exp_date (YYYY-MM-DD or null)', prof.data && 'nic_exp_date' in prof.data && (prof.data.nic_exp_date === null || /^\d{4}-\d{2}-\d{2}$/.test(prof.data.nic_exp_date)), String(prof.data?.nic_exp_date));
check('profile has emergency_contact key', prof.data && 'emergency_contact' in prof.data);
check('GET profile of another card with a token → 403', (await call('GET', `/auth/profile/${O}`, { t: token })).status === 403);
check('GET profile without token (installed builds) → 200', (await call('GET', `/auth/profile/${C}`)).status === 200);

// ── 4. Leave types ──────────────────────────────────────────────────
console.log('\n# 4. leave types');
const lt = await call('GET', `/auth/leave-types/${C}`, { t: token });
const items = lt.data?.body?.items ?? [];
check('leave-types → 200 with items and body.items', lt.status === 200 && Array.isArray(lt.data?.items) && items.length === lt.data.items.length);
check('every item has the documented keys', items.length > 0 && items.every((i) => ['leave_type_pk', 'leave_type', 'leave_desc', 'entitlement', 'balance', 'total_balance', 'pending_days', 'is_od'].every((k) => k in i)));
const od = items.filter((i) => i.is_od);
check('OD types are unmetered (999 / 0 pending)', od.every((i) => i.balance === 999 && i.pending_days === 0), `${od.length} OD type(s)`);
check('leave-types of another card → 403', (await call('GET', `/auth/leave-types/${O}`, { t: token })).status === 403);
check('apply-leave for another card → 403', (await call('POST', `/auth/apply-leave/${O}`, { t: token, json: { leave_type_pk: 1, from_date: '2099-01-05', to_date: '2099-01-05', reason: 'x' } })).status === 403);
check('apply-leave unknown leave_type_pk → 400', (await call('POST', `/auth/apply-leave/${C}`, { t: token, json: { leave_type_pk: 987654, from_date: '2099-01-05', to_date: '2099-01-05', reason: 'x' } })).status === 400);

// ── 5. Attendance flags ─────────────────────────────────────────────
console.log('\n# 5. attendance report-range');
const ar = await call('GET', `/auth/attendance/report-range/${C}?from_date=${FROM}&to_date=${TO}`, { t: token });
const days = ar.data?.items ?? [];
const FLAGS = ['is_absent', 'absent_days', 'is_leave', 'leave_type', 'leave_desc', 'is_holiday', 'is_rest', 'is_half_day', 'half_day', 'is_late', 'is_outdoor_duty', 'roster_remarks'];
check('report-range → 200', ar.status === 200, `${days.length} day(s)`);
check('every day carries all the flags', days.every((d) => FLAGS.every((k) => k in d)), days.length ? '' : 'no rows in range — widen --from/--to');
check('report-range of another card → 403', (await call('GET', `/auth/attendance/report-range/${O}?from_date=${FROM}&to_date=${TO}`, { t: token })).status === 403);

// ── 6. Location history ─────────────────────────────────────────────
console.log('\n# 6. location my-history');
const lh = await call('GET', `/auth/location/my-history/${C}?date=${TO}`, { t: token });
check('my-history → 200 with points array', lh.status === 200 && Array.isArray(lh.data?.body?.points), `${lh.data?.body?.points?.length} point(s)`);
check('my-history ≤ 2000 points, ascending', (lh.data?.body?.points ?? []).length <= 2000 && (lh.data?.body?.points ?? []).every((p, i, a) => !i || a[i - 1].recorded_at <= p.recorded_at));
check('my-history bad date → 400', (await call('GET', `/auth/location/my-history/${C}?date=30-11-2026`, { t: token })).status === 400);
check('my-history of another card → 403', (await call('GET', `/auth/location/my-history/${O}?date=${TO}`, { t: token })).status === 403);

// ── 7. Photo attendance uploads ─────────────────────────────────────
console.log('\n# 7. /upload');
check('POST /upload/ without token → 401', (await call('POST', '/upload/', { form: imageForm(JPEG) })).status === 401);
check('GET history without token → 401', (await call('GET', `/upload/history/${C}`)).status === 401);
check('GET file without token → 401', (await call('GET', '/upload/file/1')).status === 401);
check('POST /upload/ empcode of someone else → 403', (await call('POST', '/upload/', { t: token, form: imageForm(JPEG, 'image/jpeg', 'p.jpg', { empcode: OTHER }) })).status === 403);
check('GET history of another card → 403', (await call('GET', `/upload/history/${O}`, { t: token })).status === 403);
check('POST /upload/ bad attendance_type → 400', (await call('POST', '/upload/', { t: token, form: imageForm(JPEG, 'image/jpeg', 'p.jpg', { attendance_type: 'LUNCH' }) })).status === 400);
check('POST /upload/ latitude 200 → 400', (await call('POST', '/upload/', { t: token, form: imageForm(JPEG, 'image/jpeg', 'p.jpg', { latitude: 200 }) })).status === 400);
// The app only knows its card number (profile card_no1): the history path and
// the form's `empcode` carry it, and it is matched against the token's card.
const card1 = (await call('GET', `/auth/profile/${C}`, { t: token })).data?.card_no1 ?? CARD;
const bareCard = String(card1).split('.')[0];
const hOwn = await call('GET', `/upload/history/${encodeURIComponent(card1)}`, { t: token });
check('GET history by own card_no1 → 200 items', hOwn.status === 200 && Array.isArray(hOwn.data?.items), `card_no1=${card1} status=${hOwn.status}`);
check('GET history by own card without company suffix → 200', (await call('GET', `/upload/history/${encodeURIComponent(bareCard)}`, { t: token })).status === 200);
check('GET history limit=abc → 400', (await call('GET', `/upload/history/${C}?limit=abc`, { t: token })).status === 400);
check('POST /upload/ PNG-named text → 415', (await call('POST', '/upload/', { t: token, form: imageForm(Buffer.from('hello world'), 'image/png', 'x.png') })).status === 415);
check('POST /upload/ 9 MB → 413', (await call('POST', '/upload/', { t: token, form: imageForm(Buffer.concat([JPEG, Buffer.alloc(9 * 1024 * 1024)])) })).status === 413);
if (WRITE_UPLOADS) {
  const u = await call('POST', '/upload/', { t: token, form: imageForm(JPEG, 'image/jpeg', 'p.jpg', { empcode: CARD, attendance_type: 'VISIT', latitude: 24.86, longitude: 67.0, accuracy: 12.5, location_name: 'Smoke', device_type: 'android', app_version: 'smoke' }) });
  check('POST /upload/ → 200 {success, tid, filename}', u.status === 200 && u.data?.success === true && Number.isInteger(u.data?.tid) && /^[a-f0-9-]{36}\.jpg$/.test(u.data?.filename ?? ''), JSON.stringify(u.data));
  const h = await call('GET', `/upload/history/${C}?limit=5`, { t: token });
  check('history newest first includes it', h.status === 200 && h.data?.items?.[0]?.tid === u.data?.tid, JSON.stringify(h.data?.items?.[0]));
  const f = await call('GET', `/upload/file/${u.data?.tid}`, { t: token });
  check('GET file returns the bytes', f.status === 200 && Buffer.compare(f.data, JPEG) === 0);
  check('GET file as another employee → 403', (await call('GET', `/upload/file/${u.data?.tid}`, { t: otherToken })).status === 403);

  // What the app actually sends: its card_no1 in the `empcode` field.
  const expected = await empcodeForCardNo(CARD);
  const u1 = await call('POST', '/upload/', { t: token, form: imageForm(JPEG, 'image/jpeg', 'p.jpg', { empcode: card1, attendance_type: 'IN', app_version: 'smoke' }) });
  check('POST /upload/ with empcode = card_no1 → 200', u1.status === 200 && u1.data?.success === true, JSON.stringify(u1.data));
  const u2 = await call('POST', '/upload/', { t: token, form: imageForm(JPEG, 'image/jpeg', 'p.jpg', { empcode: bareCard, app_version: 'smoke' }) });
  check('POST /upload/ with empcode = card without suffix → 200', u2.status === 200 && u2.data?.success === true);
  const h1 = await call('GET', `/upload/history/${encodeURIComponent(card1)}?limit=3`, { t: token });
  const row = (h1.data?.items ?? []).find((i) => i.tid === u1.data?.tid);
  check('history by card_no1 finds the upload, stored under the looked-up EMPCODE', !!row && row.empcode === expected, `stored=${row?.empcode} expected=${expected}`);
  check('history newest first', h1.data?.items?.[0]?.tid === u2.data?.tid);
  createdTids.push(...[u, u1, u2].map((x) => x.data?.tid).filter(Number.isInteger));
}

// Remove what the /upload checks created (only when not a full --write run).
if (createdTids.length && !WRITE) {
  const c = await getDirectConnection();
  try {
    for (const tid of createdTids) {
      const r = await c.execute(`SELECT SCREENSHOT_FILENAME FROM LMS_PHOTO_UPLOADS WHERE TID = :tid`, { tid });
      const name = r.rows?.[0]?.[0];
      if (name && /^[a-f0-9-]{36}\.(jpg|png)$/.test(name)) fs.rmSync(path.join(PHOTO_UPLOADS_ROOT, name), { force: true });
      await c.execute(`DELETE FROM LMS_PHOTO_UPLOADS WHERE TID = :tid`, { tid });
    }
    await c.commit();
    console.log(`\ncleaned up ${createdTids.length} upload row(s) and file(s)`);
  } finally {
    await c.close();
  }
}

// ── Existing fields unchanged ───────────────────────────────────────
if (COMPARE) {
  console.log(`\n# existing fields vs ${COMPARE}`);
  const routes = [
    `/auth/profile/${C}`,
    `/auth/leave-types/${C}`,
    `/auth/attendance/report-range/${C}?from_date=${FROM}&to_date=${TO}`,
    `/auth/location/my-history/${C}?date=${TO}`,
  ];
  // Fields this change deliberately alters: the photo link gains ?v=<mtime>.
  const intended = new Set(['profile_picture_url']);
  const sameExisting = (oldV, newV, path = '') => {
    if (oldV === null || typeof oldV !== 'object') return JSON.stringify(oldV) === JSON.stringify(newV) ? [] : [path || '(root)'];
    if (Array.isArray(oldV)) {
      if (!Array.isArray(newV) || newV.length !== oldV.length) return [`${path} (length)`];
      return oldV.flatMap((v, i) => sameExisting(v, newV[i], `${path}[${i}]`));
    }
    return Object.keys(oldV).flatMap((k) => (intended.has(k) ? [] : sameExisting(oldV[k], newV?.[k], path ? `${path}.${k}` : k)));
  };
  for (const r of routes) {
    const [a, b] = await Promise.all([call('GET', r, { base: COMPARE, t: token }), call('GET', r, { t: token })]);
    const diffs = sameExisting(a.data, b.data);
    check(`identical existing fields: ${r.split('?')[0]}`, a.status === b.status && diffs.length === 0, diffs.slice(0, 5).join(', '));
  }
}

console.log(`\n${failures ? `${failures} FAILED` : 'ALL PASSED'}`);
await closePool(1);
process.exit(failures ? 1 : 0);
