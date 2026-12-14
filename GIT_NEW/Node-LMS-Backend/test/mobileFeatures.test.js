import test from 'node:test';
import assert from 'node:assert/strict';

import { sniffImageType, declaredTypeAcceptable } from '../src/utils/imageUpload.js';
import { isOdType, isOutdoorDutyType, isWorkFromHomeType } from '../src/utils/leaveTypeKind.js';
import { normaliseEmergencyContact } from '../src/controllers/auth.controller.js';
import { parseUploadFields } from '../src/services/photoUpload.service.js';
import { employeeAccess } from '../src/middlewares/employeeAccess.middleware.js';
import { issueEmployeeToken } from '../src/services/employeeSession.service.js';

// Pure decisions behind the mobile feature routes. The routes themselves are
// exercised over HTTP by scripts/mobile_features_smoke_test.mjs.

// ── Image type by magic bytes ───────────────────────────────────────

test('JPEG and PNG are recognised by their first bytes', () => {
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'jpg');
  assert.equal(sniffImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'png');
});

test('a renamed non-image is not an image', () => {
  assert.equal(sniffImageType(Buffer.from('GIF89a....')), null);
  assert.equal(sniffImageType(Buffer.from('%PDF-1.7')), null);
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8])), null); // truncated
  assert.equal(sniffImageType(null), null);
});

test('declared part types: jpeg/png/octet-stream pass, others do not', () => {
  for (const t of ['image/jpeg', 'image/png', 'application/octet-stream', 'IMAGE/JPEG', undefined]) {
    assert.equal(declaredTypeAcceptable(t), true, String(t));
  }
  for (const t of ['image/gif', 'image/webp', 'application/pdf', 'text/plain']) {
    assert.equal(declaredTypeAcceptable(t), false, t);
  }
});

// ── Unmetered leave types ───────────────────────────────────────────

test('outdoor/on-duty and work-from-home types are unmetered', () => {
  assert.equal(isOdType('OD'), true);
  assert.equal(isOdType('OUT DOOR DUTY'), true); // LEAVE_TYPES 8 in HRMS and HRMS_YDC
  assert.equal(isOdType('On Duty'), true);
  assert.equal(isOdType('WFH'), true);
  assert.equal(isOdType('Work From Home'), true);
  assert.equal(isOutdoorDutyType('WFH'), false);
  assert.equal(isWorkFromHomeType('OD'), false);
});

test('ordinary leave types are metered', () => {
  for (const t of ['CL', 'CASUAL LEAVE', 'ML', 'EL', 'CL / ML (Contract Staff )', 'WITHOUT PAY', 'ABSENT', '', null]) {
    assert.equal(isOdType(t), false, String(t));
  }
});

// ── Emergency contact validation ────────────────────────────────────

test('relationship wins over relation; older builds sending only relation still work', () => {
  assert.equal(normaliseEmergencyContact({ name: 'A', relationship: 'Father', relation: 'X', phone: '03001234567' }).relation, 'Father');
  assert.equal(normaliseEmergencyContact({ name: 'A', relation: 'Brother', phone: '03001234567' }).relation, 'Brother');
  assert.equal(normaliseEmergencyContact({ name: 'A', relationship: '', relation: 'Brother', phone: '03001234567' }).relation, 'Brother');
});

test('E.164 and local numbers are accepted, separators dropped', () => {
  assert.equal(normaliseEmergencyContact({ name: 'A', phone: '+923001234567' }).phone, '+923001234567');
  assert.equal(normaliseEmergencyContact({ name: 'A', phone: '0300-123 4567' }).phone, '03001234567');
  assert.equal(normaliseEmergencyContact({ name: 'A', phone: '1234567' }).phone, '1234567');
});

test('bad emergency contacts are refused', () => {
  assert.ok(normaliseEmergencyContact({ phone: '03001234567' }).error); // no name
  assert.ok(normaliseEmergencyContact({ name: '  ', phone: '03001234567' }).error);
  assert.ok(normaliseEmergencyContact({ name: 'A' }).error); // no phone
  assert.ok(normaliseEmergencyContact({ name: 'A', phone: '123456' }).error); // 6 digits
  assert.ok(normaliseEmergencyContact({ name: 'A', phone: '+1234567890123456' }).error); // 16 digits
  assert.ok(normaliseEmergencyContact({ name: 'A', phone: '03001234567x' }).error);
  assert.ok(normaliseEmergencyContact({ name: 'A', phone: '0300+1234567' }).error);
  assert.ok(normaliseEmergencyContact({ name: 'x'.repeat(101), phone: '03001234567' }).error);
  assert.ok(normaliseEmergencyContact({ name: 'A', relationship: 'r'.repeat(51), phone: '03001234567' }).error);
});

// ── Photo upload form fields ────────────────────────────────────────

test('upload fields: type is normalised, numbers parsed, blanks become null', () => {
  const { fields } = parseUploadFields({ attendance_type: 'in', latitude: '24.86', longitude: '67.00', accuracy: '12.5', location_name: '' });
  assert.equal(fields.attendance_type, 'IN');
  assert.equal(fields.latitude, 24.86);
  assert.equal(fields.accuracy, 12.5);
  assert.equal(fields.location_name, null);
  assert.equal(parseUploadFields({}).fields.attendance_type, null);
});

test('upload fields: bad values are refused', () => {
  assert.ok(parseUploadFields({ attendance_type: 'LUNCH' }).error);
  assert.ok(parseUploadFields({ latitude: '91' }).error);
  assert.ok(parseUploadFields({ longitude: 'abc' }).error);
  assert.ok(parseUploadFields({ accuracy: '-1' }).error);
  assert.ok(parseUploadFields({ mobile_no: 'call me' }).error);
});

// ── Access gate (no DB: only the paths that never reach the HR-admin lookup) ──

const run = async (mw, { auth, params = {}, query = {} } = {}) => {
  const req = { headers: auth ? { authorization: `Bearer ${auth}` } : {}, params, query, body: {}, method: 'GET', baseUrl: '' };
  let status = 200;
  let nextCalled = false;
  const res = { locals: {}, status(s) { status = s; return this; }, json() { return this; } };
  await mw(req, res, () => { nextCalled = true; });
  return { status, nextCalled, res };
};

test('strict gate: no token → 401; own card → through', async () => {
  const mw = employeeAccess({ strict: true });
  assert.equal((await run(mw, { params: { card_no: '100002.1' } })).status, 401);
  assert.equal((await run(mw, { auth: 'forged.token', params: { card_no: '100002.1' } })).status, 401);
  const ok = await run(mw, { auth: issueEmployeeToken('100002.1'), params: { card_no: '100002.1' } });
  assert.equal(ok.nextCalled, true);
  assert.equal(ok.res.locals.employee.card_no, '100002.1');
  // The same person without the company suffix.
  assert.equal((await run(mw, { auth: issueEmployeeToken('100002.1'), params: { card_no: '100002' } })).nextCalled, true);
});

test('lenient gate: no token still passes (installed builds); EMPLOYEE_AUTH_STRICT makes it 401', async () => {
  const mw = employeeAccess();
  assert.equal((await run(mw, { params: { card_no: '100002.1' } })).nextCalled, true);
  process.env.EMPLOYEE_AUTH_STRICT = 'true';
  try {
    assert.equal((await run(mw, { params: { card_no: '100002.1' } })).status, 401);
  } finally {
    delete process.env.EMPLOYEE_AUTH_STRICT;
  }
});
