import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cvContentMatches, profileFromMetrics, basicProfileFromText, SLUG_RE } from '../src/services/careersPortal.service.js';
import { careersApplySchema, formIssues, fieldLabel } from '../src/models/careers.schema.js';
import { clientIp, rateLimit } from '../src/middlewares/rateLimit.middleware.js';

test('CV content must match its extension', () => {
  assert.ok(cvContentMatches(Buffer.from('%PDF-1.7 ...'), 'pdf'));
  assert.ok(!cvContentMatches(Buffer.from('<html>'), 'pdf'));
  assert.ok(cvContentMatches(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1]), 'docx'));
  assert.ok(cvContentMatches(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'doc'));
  assert.ok(!cvContentMatches(Buffer.from('%PDF-'), 'exe'));
});

test('extracted metrics map onto form fields', () => {
  const p = profileFromMetrics({
    contact_info: { name: 'Ali Khan', email: 'ali@x.com', phone: 923001234567, location: 'Karachi' },
    profile_summary: 'Engineer',
    skills: ['SQL', '', 'Oracle'],
    education: [{ institution: 'NED', degree: 'BE', graduation_year: '2015' }],
    experience: [{ company: 'ACME', role: 'Lead', duration: 'Jan 2020 - Present' }, { company: 'B', role: 'Dev', duration: '2 years' }],
  });
  assert.equal(p.name, 'Ali Khan');
  assert.equal(p.mobile, '923001234567');
  assert.deepEqual(p.skills, ['SQL', 'Oracle']);
  assert.equal(p.current_company, 'ACME');
  assert.deepEqual([p.experience[0].start_date, p.experience[0].end_date], ['Jan 2020', 'Present']);
  assert.deepEqual([p.experience[1].start_date, p.experience[1].end_date], ['2 years', '']);
  assert.equal(p.education[0].institution, 'NED');
  assert.deepEqual(profileFromMetrics(null).education, []);
});

test('regex fallback finds email and phone', () => {
  const p = basicProfileFromText('Name\nE-mail: a.b@mail.co.uk  Contact: +92-348-2058008');
  assert.equal(p.email, 'a.b@mail.co.uk');
  assert.equal(p.mobile, '+92-348-2058008');
});

test('slug format', () => {
  assert.ok(SLUG_RE.test('dewan-cement'));
  assert.ok(!SLUG_RE.test('../etc'));
  assert.ok(!SLUG_RE.test('-x'));
});

const valid = {
  job_id: '12', upload_token: 't',
  form: { name: 'Ali Khan', email: 'ali@x.com', mobile: '0300 1234567', declaration_accepted: true },
};

test('apply schema: minimal valid form passes, required fields enforced', () => {
  assert.ok(careersApplySchema.safeParse(valid).success);
  assert.ok(careersApplySchema.safeParse({ ...valid, form: { ...valid.form, cnic: '' } }).success);
  assert.ok(careersApplySchema.safeParse({ ...valid, form: { ...valid.form, cnic: '42101-1234567-1' } }).success);
  for (const bad of [
    { email: 'nope' }, { mobile: 'abc' }, { name: '' }, { declaration_accepted: false }, { cnic: '123' },
    { declarations: { convicted: { answer: 'maybe' } } }, { education: Array(11).fill({}) },
  ]) {
    assert.ok(!careersApplySchema.safeParse({ ...valid, form: { ...valid.form, ...bad } }).success, JSON.stringify(bad));
  }
});

test('client IP: socket when public, right-most public XFF behind the proxy', () => {
  assert.equal(clientIp({ socket: { remoteAddress: '8.8.8.8' }, headers: { 'x-forwarded-for': '1.1.1.1' } }), '8.8.8.8');
  assert.equal(clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '6.6.6.6, 5.5.5.5, 10.0.0.2' } }), '5.5.5.5');
});

test('rate limit answers 429 after max', () => {
  const mw = rateLimit({ windowMs: 60000, max: 2 });
  const req = { socket: { remoteAddress: '9.9.9.9' }, headers: {} };
  let status = 200, nexts = 0;
  const res = { set() {}, status(s) { status = s; return this; }, json() { return this; } };
  for (let i = 0; i < 3; i++) mw(req, res, () => nexts++);
  assert.equal(nexts, 2);
  assert.equal(status, 429);
});

test('CV Python: CV_PYTHON, then the AI venv, then the LMS-Backend venv, then python', async () => {
  const { pythonExe } = await import('../src/services/careersPortal.service.js');
  const ai = /LMS-Backend[\\/]AI[\\/]\.venv[\\/]Scripts[\\/]python\.exe$/;
  const lms = /LMS-Backend[\\/]\.venv[\\/]Scripts[\\/]python\.exe$/;
  assert.equal(pythonExe({ CV_PYTHON: 'C:/py/python.exe' }, () => true), 'C:/py/python.exe');
  assert.match(pythonExe({}, () => true), ai);
  assert.match(pythonExe({}, (p) => lms.test(p) && !ai.test(p)), lms);
  assert.equal(pythonExe({}, () => false), 'python');
});

test('job location: same LCODE under two companies gives the job company\'s name', async (t) => {
  const { JOB_LOCATION_SQL } = await import('../src/services/careersPortal.service.js');
  const { getDirectConnection } = await import('../src/config/database.js');
  let c;
  try {
    c = await getDirectConnection();
  } catch {
    t.skip('no database configured');
    return;
  }
  try {
    // The WITH names shadow the real tables, so this runs on made-up rows only.
    // Company 4's row comes first, as the old "ROWNUM = 1" lookup picked it.
    const sql = `
      WITH COM_LOCATION AS (
        SELECT '2' LCODE, 4 COMPC, 'Head Office (Sugar)' DESCR FROM DUAL UNION ALL
        SELECT '2', 1, 'Head Office' FROM DUAL UNION ALL
        SELECT '9', 4, 'Only Company 4' FROM DUAL),
      j AS (SELECT 1 ID, 2 BRNCH, 1 COMPC FROM DUAL UNION ALL
            SELECT 2, 2, 4 FROM DUAL UNION ALL
            SELECT 3, 9, 1 FROM DUAL)
      SELECT j.ID, ${JOB_LOCATION_SQL} AS LOCATION FROM j ORDER BY j.ID`;
    const rows = (await c.execute(sql, {}, { outFormat: 4002 })).rows;
    assert.deepEqual(rows.map((r) => r.LOCATION), ['Head Office', 'Head Office (Sugar)', 'Only Company 4']);
  } finally {
    await c.close();
  }
});

test('apply schema: experience years are numbers 0-60; "Fresh" and the like mean 0', () => {
  const years = (v) => careersApplySchema.safeParse({ ...valid, form: { ...valid.form, total_experience_years: v } });
  for (const [input, out] of [['5', '5'], ['1.5', '1.5'], [' 12 ', '12'], ['0', '0'], ['60', '60'], [3, '3'],
    ['Fresh', '0'], ['fresher', '0'], ['NIL', '0'], ['none', '0'], ['', null], [null, null]]) {
    const r = years(input);
    assert.ok(r.success, `${input} should pass`);
    assert.equal(r.data.form.total_experience_years, out, String(input));
  }
  for (const bad of ['61', '1.25', '-1', 'five', '3 years 4 months', '2-3']) {
    const r = years(bad);
    assert.ok(!r.success, `${bad} should fail`);
    assert.equal(formIssues(r.error.issues).field, 'total_experience_years');
  }
  // Relevant and non-relevant use the same rule.
  assert.ok(!careersApplySchema.safeParse({ ...valid, form: { ...valid.form, relevant_experience_years: 'abc' } }).success);
  assert.equal(careersApplySchema.safeParse({ ...valid, form: { ...valid.form, non_relevant_experience_years: 'Fresh' } }).data.form.non_relevant_experience_years, '0');
});

test('422 body names the field with a plain message, never Zod wording', () => {
  const issues = (form) => careersApplySchema.safeParse({ ...valid, form: { ...valid.form, ...form } }).error.issues;

  const exp = formIssues(issues({ total_experience_years: 'ten years' }));
  assert.equal(exp.field, 'total_experience_years');
  assert.equal(exp.detail, 'Total experience: enter a number of years, e.g. 0 or 1.5');

  const long = formIssues(issues({ blood_group: 'x'.repeat(11) }));
  assert.equal(long.detail, 'Blood group: too long (at most 10 characters)');

  const many = formIssues(issues({ email: 'nope', education: [{ degree: 'x'.repeat(301) }] }));
  assert.equal(many.errors.email, 'enter a valid email address');
  assert.equal(many.errors['education.0.degree'], 'too long (at most 300 characters)');
  assert.equal(fieldLabel(['form', 'education', 0, 'degree']), 'Education 1, degree');

  const missing = formIssues(careersApplySchema.safeParse({ job_id: '1', upload_token: 't', form: { email: 'a@b.co', mobile: '0300 1234567', declaration_accepted: true } }).error.issues);
  assert.equal(missing.detail, 'Full name: this is required');

  for (const body of [exp, long, many, missing]) assert.doesNotMatch(body.detail, /Too big|Too small|Invalid input|expected/);
});
