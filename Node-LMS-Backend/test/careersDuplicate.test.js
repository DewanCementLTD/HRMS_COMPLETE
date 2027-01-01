import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installFakeOracle } from './helpers/fakeOracle.js';

// One application per person per job, run through submitApplication on a made-up
// database: a few rows in memory, and every statement recorded.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'careers-dup-'));
process.env.EMP_DOCS_ROOT = path.join(root, 'EMP_DOCS');
after(() => fs.rmSync(root, { recursive: true, force: true }));

const db = { candidates: [], apps: [], forms: [] };
const ran = installFakeOracle(async (sql, b) => {
  await new Promise((r) => setImmediate(r)); // let parallel submits interleave
  if (/FROM RECRUITMENT_JOBS j\s+JOIN RECRUITMENT_PORTAL_JOBS/.test(sql)) return { rows: [{ JOB_ID: b.j, JOB_TITLE: 'Trainee Engineer', BRNCH: null }] };
  if (/JSON_VALUE\(f\.FORM_DATA, '\$\.cnic'\)/.test(sql)) {
    return {
      rows: db.apps.filter((a) => a.job === b.j).map((a) => {
        const d = db.candidates.find((x) => x.id === a.cand);
        const f = db.forms.find((x) => x.app === a.id)?.data ?? {};
        return { EMAIL: a.email, MOBILE: a.mobile, CAND_EMAIL: d.email, CAND_MOBILE: d.mobile, CNIC: f.cnic, FORM_EMAIL: f.email, FORM_MOBILE: f.mobile };
      }),
    };
  }
  if (/SELECT CANDIDATE_ID, CANDIDATE_NAME FROM RECRUITMENT_CANDIDATES WHERE/.test(sql)) {
    const ten = /SUBSTR\(REGEXP_REPLACE/.test(sql);
    const hit = db.candidates.find((c) => c.email.toLowerCase() === b.em
      || (ten ? c.mobile.replace(/\D/g, '').slice(-10) : c.mobile) === b.mb);
    return { rows: hit ? [{ CANDIDATE_ID: hit.id, CANDIDATE_NAME: hit.name }] : [] };
  }
  if (/INSERT INTO RECRUITMENT_CANDIDATES \(/.test(sql)) {
    db.candidates.push({ id: db.candidates.length + 1, name: b.name, email: b.email, mobile: b.mobile });
    return { outBinds: { out_id: [db.candidates.length] } };
  }
  if (/SELECT CANDIDATE_NAME, MOBILE, EMAIL FROM RECRUITMENT_CANDIDATES/.test(sql)) {
    const c = db.candidates.find((x) => x.id === b.cid);
    return { rows: [{ CANDIDATE_NAME: c.name, MOBILE: c.mobile, EMAIL: c.email }] };
  }
  if (/INSERT INTO RECRUITMENT_APPLICATIONS/.test(sql)) {
    db.apps.push({ id: 100 + db.apps.length, job: b.jid, cand: b.cid, email: b.email, mobile: b.mobile });
    return { outBinds: { out_id: [db.apps.at(-1).id] } };
  }
  if (/INSERT INTO RECRUITMENT_APP_FORMS/.test(sql)) { db.forms.push({ app: b.a, data: JSON.parse(b.f.val) }); return {}; }
  if (/SELECT COMPC, BRNCH, CV_FILE_PATH/.test(sql)) return { rows: [{ COMPC: null, BRNCH: null, CV_FILE_PATH: null }] };
  if (/^\s*UPDATE/.test(sql)) return { rowsAffected: 1 };
  return {};
});

const { submitApplication, saveUpload, matchedIdentity } = await import('../src/services/careersPortal.service.js');

const portal = { compc: 1, slug: 'demo', display_name: 'Demo' };
const apply = async (form, jobId = 421) => {
  const { token } = await saveUpload(1, Buffer.from('%PDF-1.4'), 'pdf');
  return submitApplication({ portal, jobId, uploadToken: token, cvFileName: 'cv.pdf', form: { name: 'Test Person', ...form }, photo: null, ip: null });
};
const filesOf = () => fs.readdirSync(root, { recursive: true }).filter((f) => !f.includes('PORTAL_UPLOADS')).length;
const size = () => [db.candidates.length, db.apps.length, db.forms.length, filesOf()];
const writes = () => ran.filter((r) => /^\s*(INSERT|UPDATE|DELETE|MERGE)/i.test(r.sql)).length;

const refused = async (form, jobId) => {
  const before = [...size(), writes()];
  const r = await apply(form, jobId);
  assert.equal(r.code, 409);
  assert.equal(r.message, 'You have already applied for this position.');
  assert.deepEqual([...size(), writes()], before, 'nothing may be saved');
};

const first = { email: 'ali@x.com', mobile: '+92 300 1234567', cnic: '42101-1234567-1' };

test('first application is accepted', async () => {
  assert.equal((await apply(first)).status, 'success');
});

test('same CNIC (with or without dashes), new email and mobile, same job: 409 and nothing saved', async () => {
  await refused({ email: 'new1@x.com', mobile: '0311-7654321', cnic: '4210112345671' });
});

test('same mobile in another format, new email, same job: 409', async () => {
  for (const mobile of ['0300-1234567', '03001234567', '923001234567', '0300 1234567']) await refused({ email: 'new2@x.com', mobile, cnic: null });
});

test('same email in another case, same job: 409', async () => {
  await refused({ email: ' ALI@x.com', mobile: '0322-0000000', cnic: null });
});

test('same CNIC on a different job: accepted', async () => {
  const r = await apply({ email: 'new3@x.com', mobile: '0333-1111111', cnic: '42101-1234567-1' }, 441);
  assert.equal(r.status, 'success');
});

test('a returning applicant with the mobile written differently reuses the candidate record', async () => {
  const before = db.candidates.length;
  assert.equal((await apply({ email: 'new4@x.com', mobile: '0300-1234567', cnic: null }, 500)).status, 'success');
  assert.equal(db.candidates.length, before);
  assert.equal(db.apps.at(-1).cand, 1);
});

test('two quick submits with different emails: only one passes', async () => {
  for (const [a, b] of [
    [{ mobile: '0344-1111111', cnic: '35202-1111111-1' }, { mobile: '0345-2222222', cnic: '3520211111111' }],
    [{ mobile: '0346-3333333', cnic: null }, { mobile: '+923463333333', cnic: null }],
  ]) {
    const r = await Promise.all([apply({ email: `p${a.mobile}@x.com`, ...a }, 600), apply({ email: `q${b.mobile}@x.com`, ...b }, 600)]);
    assert.deepEqual(r.map((x) => x.status).sort(), ['error', 'success']);
  }
});

test('matching rules: short mobile, short CNIC and blanks never match', () => {
  assert.equal(matchedIdentity({ mobile: '1234567' }, [{ mobile: '1234567' }]), null);
  assert.equal(matchedIdentity({ cnic: '12345' }, [{ cnic: '12345' }]), null);
  assert.equal(matchedIdentity({ cnic: '', mobile: null, email: '' }, [{ cnic: '', mobile: null, email: '' }]), null);
  assert.equal(matchedIdentity({ mobile: '+92-300-1234567' }, [{ mobile: '0300 1234567' }]), 'mobile');
});
