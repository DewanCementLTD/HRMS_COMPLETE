import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { installFakeOracle } from './helpers/fakeOracle.js';

// "Download all", over HTTP through the real routes, on a made-up database and a temp EMP_DOCS.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-export-'));
process.env.EMP_DOCS_ROOT = path.join(root, 'EMP_DOCS');
process.env.RBAC_ENABLED = 'true';
process.env.EMPLOYEE_SESSION_SECRET = 'test-secret';
fs.mkdirSync(path.join(root, 'EMP_DOCS', 'CVS'), { recursive: true });
fs.writeFileSync(path.join(root, 'EMP_DOCS', 'CVS', 'one.pdf'), '%PDF-1.4 cv one');
fs.writeFileSync(path.join(root, 'EMP_DOCS', 'CVS', 'photo.jpg'), 'not really a jpeg');

const SCREEN = { SYSTM: 'HW', MODUL: 'HW_HR_ADMIN', QUERY: 'Y' };
// card = employee code = USRID. VIEW has no export right, EXP1/EXP2 have it, FULL is an HRMS Admin.
const roles = {
  VIEW: { ROLE_ID: 1, IS_FULL: 'N', perm: SCREEN },
  EXP1: { ROLE_ID: 2, IS_FULL: 'N', perm: { ...SCREEN, PRINT: 'Y' } },
  EXP2: { ROLE_ID: 2, IS_FULL: 'N', perm: { ...SCREEN, PRINT: 'Y' } },
  FULL: { ROLE_ID: 3, IS_FULL: 'Y', perm: SCREEN },
};
const evaluated = (id, score, rec) => ({
  EVALUATION_ID: id, OVERALL_SCORE: score, COMPATIBILITY: score, TECHNICAL_MATCH: score, EXPERIENCE_MATCH: score,
  RECOMMENDATION: rec, SUMMARY: 'Line one\nline two', MODEL_NAME: 'secret-model', PROCESSED_AT: '2026-12-31 10:00:00',
});
// In the order the ranking SQL returns them: score first, not evaluated last.
const ranking = [
  { APP_ID: 90001, CANDIDATE_ID: 70001, CANDIDATE_NAME: 'Ali Khan', STATUS: 'SHORTLISTED', APP_DATE: '2026-12-01', ...evaluated(1, 91, 'Hire') },
  { APP_ID: 90002, CANDIDATE_ID: 70002, CANDIDATE_NAME: 'Ali Khan', STATUS: 'PENDING', APP_DATE: '2026-12-02', ...evaluated(2, 60, 'Interview') },
  { APP_ID: 90003, CANDIDATE_ID: 70003, CANDIDATE_NAME: 'محمد علی', STATUS: 'PENDING', APP_DATE: '2026-12-03', EVALUATION_ID: null, OVERALL_SCORE: null },
];
const forms = {
  90001: { name: 'Ali Khan', father_name: '=cmd|calc', mobile: '+92 300 1234567', skills: ['SQL', 'Excel'], education: [{ degree: 'BE', institution: 'NED, Karachi' }, { degree: 'MBA', year: '2020' }], declaration_accepted: true },
  90003: { name: 'محمد علی', city: 'کراچی' },
};
const extras = [
  { APP_ID: 90001, NOTES: 'Call, "soon"', CV_FILE_PATH: 'EMP_DOCS/CVS/one.pdf' },
  { APP_ID: 90002, NOTES: null, CV_FILE_PATH: 'EMP_DOCS/CVS/missing.pdf' },
  { APP_ID: 90003, NOTES: null, CV_FILE_PATH: null },
];

let holdExtras = null; // a promise that keeps an export "running"
const ran = installFakeOracle(async (sql, b) => {
  if (/SELECT USRID FROM SEC_USERNAME WHERE ECODE/.test(sql)) return { rows: [{ USRID: b.ec }] };
  if (/AS ACTIVE\s+FROM SEC_USERNAME/.test(sql)) return { rows: [{ USRID: b.u, ACTIVE: 'Y' }] };
  if (/FROM HR_EMP_MASTER h/.test(sql)) { const k = Object.values(b)[0]; return { rows: [{ MOBILE: '', EMPCODE: k, UNIT_ID: 1 }] }; }
  if (/FROM SEC_USERCMPN/.test(sql)) return { rows: [{ COMPC: '1' }] };
  if (/FROM SEC_USERROLE ur JOIN/.test(sql)) return { rows: [{ ...roles[b.u], COMPC: '*', ROLE_NAME: b.u, STATS: 'E' }] };
  if (/FROM SEC_ROLEPERM/.test(sql)) return { rows: [{ ROLE_ID: roles[b.u].ROLE_ID, ...roles[b.u].perm }] };
  if (/SELECT TO_CHAR\(COMPC\) AS COMPC FROM COMPANY_INFO/.test(sql)) return { rows: [{ COMPC: '1' }] };
  if (/SELECT JOB_TITLE, JOB_DESC/.test(sql)) return { rows: b.jid === 999 ? [] : [{ JOB_TITLE: 'Trainee Engineer (Mech)', COMPC: 1, BRNCH: null }] };
  if (/ORDER BY e\.OVERALL_SCORE DESC NULLS LAST/.test(sql)) return { rows: ranking };
  if (/SELECT UNIT_NAME FROM UNIT_MST/.test(sql)) return { rows: [{ UNIT_NAME: 'Demo Company' }] };
  if (/SELECT a\.APP_ID, a\.NOTES/.test(sql)) { await holdExtras; return { rows: extras }; }
  if (/SELECT f\.FORM_DATA/.test(sql)) {
    return { rows: forms[b.a] ? [{ FORM_DATA: JSON.stringify(forms[b.a]), PHOTO_PATH: b.a === 90001 ? 'EMP_DOCS/CVS/photo.jpg' : null, SUBMITTED_AT: '2026-12-01 09:00', COMPC: 1 }] : [] };
  }
  return {};
});

const exporter = await import('../src/services/recruitmentExport.service.js');
const { rankJobApplicants } = await import('../src/services/recruitment.service.js');
const { pngIsSound, visualOrder, buildFormPdf } = await import('../src/services/recruitmentPdf.service.js');
const { issueEmployeeToken } = await import('../src/services/employeeSession.service.js');
const app = (await import('../src/app.js')).default;

let base; let server;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/recruitment`;
});
after(() => { server.close(); server.closeAllConnections(); fs.rmSync(root, { recursive: true, force: true }); });

const call = (card, url, opts = {}) => fetch(`${base}${url}?admin_card_no=${card}`, {
  ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${issueEmployeeToken(card)}`, ...opts.headers },
});
const startAs = (card, body = {}, job = 421) => call(card, `/jobs/${job}/export`, { method: 'POST', body: JSON.stringify(body) });
const audits = () => ran.filter((r) => /INSERT INTO SEC_UPD_DEL_LOG/.test(r.sql)).map((r) => r.binds);

/** Starts an export, waits for it, unpacks the ZIP. */
const exportAndUnzip = async (card, body) => {
  const res = await startAs(card, body);
  assert.equal(res.status, 202);
  const e = await res.json();
  await exporter.getExport(e.export_id).finished;
  const dl = await call(card, `/exports/${e.export_id}/file`);
  assert.equal(dl.status, 200);
  const out = fs.mkdtempSync(path.join(root, 'out-'));
  fs.writeFileSync(path.join(out, 'x.zip'), Buffer.from(await dl.arrayBuffer()));
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(tar, ['-xf', path.join(out, 'x.zip'), '-C', out]);
  fs.rmSync(path.join(out, 'x.zip'));
  return { id: e.export_id, out, headers: dl.headers, names: fs.readdirSync(out).sort(), csv: fs.readFileSync(path.join(out, 'Applicants.csv'), 'utf8') };
};

test('CSV: escaping, BOM and formula guard', () => {
  assert.equal(exporter.csvCell('a,"b"\nc'), '"a,""b""\nc"');
  for (const v of ['=1+1', '+92300', '-5', '@x', ' =1']) assert.equal(exporter.csvCell(v)[0], "'", v);
  assert.equal(exporter.csvCell('0300-1'), '0300-1');
  assert.equal(exporter.csvCell(null), '');
  assert.equal(exporter.csvCell(0), '0');
  assert.equal(exporter.toCsv([['کراچی', 1]]), '\uFEFFکراچی,1\r\n');
});

test('folder names: ASCII, at most 40 characters, never empty', () => {
  assert.equal(exporter.asciiName('  Ali  Khan-Jr. '), 'Ali_Khan_Jr');
  assert.equal(exporter.asciiName('José Ñandú'), 'Jose_Nandu');
  assert.equal(exporter.asciiName('محمد علی'), 'Unnamed');
  assert.equal(exporter.asciiName(null), 'Unnamed');
  assert.equal(exporter.asciiName('../../etc/passwd'), 'etc_passwd');
  assert.ok(exporter.asciiName('a b '.repeat(40)).length <= 40);
});

test('no export right: 403 for start, status and file; nothing is started', async () => {
  const before = audits().length;
  for (const r of [await startAs('VIEW'), await call('VIEW', '/exports/some-id'), await call('VIEW', '/exports/some-id/file')]) {
    assert.equal(r.status, 403);
    assert.equal((await r.json()).detail.code, 'NO_ACCESS'); // from the export gate, not the HR admin gate
  }
  assert.equal(audits().length, before);
  assert.equal((await fetch(`${base}/exports/some-id?admin_card_no=EXP1`)).status, 401);
});

test('the ZIP: ranking order, unique names without ids, missing files noted, no AI model or date', async () => {
  const { out, names, csv, headers } = await exportAndUnzip('EXP1');
  assert.deepEqual(names, ['001_Ali_Khan', '002_Ali_Khan', '003_Unnamed', 'Applicants.csv']);
  assert.match(headers.get('content-disposition'), /^attachment; filename="Trainee_Engineer_Mech_\d{4}-\d\d-\d\d\.zip"$/);
  assert.deepEqual(fs.readdirSync(path.join(out, '001_Ali_Khan')).sort(), ['AI_Evaluation.pdf', 'CV.pdf', 'Form.pdf', 'Photo.jpg']);
  assert.deepEqual(fs.readdirSync(path.join(out, '002_Ali_Khan')).sort(), ['AI_Evaluation.pdf', 'Form.pdf']);

  // Same order as the ranking API.
  const api = await rankJobApplicants(421, 0);
  const lines = csv.slice(1).trim().split('\r\n');
  assert.equal(lines.length, 1 + api.candidates.length);
  api.candidates.forEach((c, i) => assert.ok(lines[i + 1].startsWith(`${i + 1},${String(i + 1).padStart(3, '0')}_`) && lines[i + 1].includes(c.app_date)));

  assert.ok(csv.startsWith('\uFEFFRank,Folder,'));
  assert.match(lines[0], /Father's \/ Husband's Name/);
  assert.match(lines[1], /'=Cmd\|Calc/);
  assert.match(lines[1], /'\+92 300 1234567/);
  assert.match(lines[1], /"BE \| NED, Karachi; MBA \| 2020"/);
  assert.match(lines[1], /"Call, ""Soon"""/);
  assert.match(lines[1], /Line One Line Two/);
  assert.match(lines[2], /CV File Missing Or Unreadable; No Form On Record$/);
  assert.match(lines[3], /Not Evaluated/);
  assert.match(lines[3], /کراچی/);
  assert.doesNotMatch(csv, /9000\d|7000\d|secret-model|2026-12-31|father_name/);
});

test('filter: only matching applications', async () => {
  const rec = await exportAndUnzip('EXP1', { recommendation: 'Interview' });
  assert.deepEqual(rec.names, ['001_Ali_Khan', 'Applicants.csv']);
  assert.match(rec.csv, /2026-12-02/);
  const none = await exportAndUnzip('EXP1', { recommendation: 'NONE' });
  assert.deepEqual(none.names, ['001_Unnamed', 'Applicants.csv']);
  const status = await exportAndUnzip('EXP1', { status: 'PENDING' });
  assert.equal(status.names.length, 3);
  assert.equal((await startAs('EXP1', { status: 'REJECTED' })).status, 404);
  assert.equal((await startAs('EXP1', { recommendation: 'nope' })).status, 422);
  assert.equal((await startAs('EXP1', {}, 999)).status, 404);
});

test('only the starter or a full admin downloads; every start and download is in the history', async () => {
  const before = audits().length;
  const { id } = await exportAndUnzip('EXP1', { status: 'SHORTLISTED' });
  assert.equal((await call('EXP2', `/exports/${id}/file`)).status, 403);
  assert.equal((await (await call('EXP2', `/exports/${id}`)).json()).can_download, false);
  assert.equal((await call('FULL', `/exports/${id}/file`, { headers: { Range: 'bytes=0-9' } })).status, 206);
  const log = audits().slice(before);
  assert.deepEqual(log.map((a) => [a.tbl, a.type, a.actor, a.target]), [
    ['RECRUITMENT_EXPORT', 'EXPORT_START', 'EXP1', '421'],
    ['RECRUITMENT_EXPORT', 'EXPORT_DOWNLOAD', 'EXP1', '421'],
    ['RECRUITMENT_EXPORT', 'EXPORT_DOWNLOAD', 'FULL', '421'],
  ]);
  assert.deepEqual(JSON.parse(log[0].newv), { job_id: 421, filter: { status: 'SHORTLISTED', recommendation: null }, count: 1 });
});

test('a second request while one runs returns the running export; not downloadable yet', async () => {
  let release;
  holdExtras = new Promise((r) => { release = r; });
  const [a, b] = await Promise.all([startAs('EXP1'), startAs('EXP1')]);
  const [x, y] = [await a.json(), await b.json()];
  assert.equal(x.export_id, y.export_id);
  assert.equal(x.status, 'running');
  assert.equal(x.total, 3);
  assert.equal((await call('EXP1', `/exports/${x.export_id}/file`)).status, 409);
  release(); holdExtras = null;
  await exporter.getExport(x.export_id).finished;
  const s = await (await call('EXP1', `/exports/${x.export_id}`)).json();
  assert.equal(s.status, 'ready');
  assert.equal(s.done, 3);
  assert.ok(s.size > 0);
});

test('cleanup: work folders go at once, ZIPs after 24 hours', async () => {
  const dir = path.join(root, 'EMP_DOCS', 'Demo Company', 'RECRUITMENT_EXPORTS');
  assert.ok(fs.readdirSync(dir).every((f) => /\.(zip|json)$/.test(f)));
  const left = path.join(dir, '00000000-0000-0000-0000-000000000000_work');
  fs.mkdirSync(left);
  exporter.sweepExports();
  assert.ok(!fs.existsSync(left));
  assert.ok(fs.readdirSync(dir).length > 0);
  exporter.sweepExports(Date.now() + 25 * 3600 * 1000);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('Urdu is placed right to left, Latin and digits inside it stay readable', () => {
  assert.deepEqual(visualOrder('محمد علی').pieces, ['علی', ' ', 'محمد']);
  assert.deepEqual(visualOrder('گلی Block 13').pieces, ['Block', ' ', '13', ' ', 'گلی']);
  assert.deepEqual(visualOrder('نمبر ۱۲').pieces, ['۱', '۲', ' ', 'نمبر']);
  assert.deepEqual(visualOrder('Ali Khan').pieces, ['Ali', ' ', 'Khan']);
});

test('a damaged PNG photo is left out of the PDF instead of crashing the server', async () => {
  const chunk = (type, data) => { const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); return b; };
  const png = (raw, idat = zlib.deflateSync(raw)) => {
    const head = Buffer.alloc(13); head.writeUInt32BE(2, 0); head.writeUInt32BE(2, 4); head[8] = 8; head[9] = 6; // 2x2 RGBA
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  };
  const good = png(Buffer.alloc(18));
  const badFilter = Buffer.alloc(18); badFilter[9] = 9;
  assert.ok(pngIsSound(good));
  for (const bad of [png(badFilter), png(Buffer.alloc(5)), png(null, Buffer.from('garbage')), good.subarray(0, 20)]) {
    assert.ok(!pngIsSound(bad));
    assert.match((await buildFormPdf({ form: { name: 'A' }, photo: bad })).toString('latin1', 0, 5), /%PDF-/);
  }
  assert.match((await buildFormPdf({ form: { name: 'A' }, photo: good })).toString('latin1', 0, 5), /%PDF-/);
});
