import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildAccess, missingRights, actionsOfRow } from '../src/services/access.service.js';
import { cleanPerms } from '../src/services/rbacAdmin.service.js';
import { requireRbac, requirePermission } from '../src/middlewares/permission.middleware.js';

const viewer = { role_id: 3, name: 'Market Data Viewer', is_full: false, active: true };
const viewerPerms = [{ role_id: 3, systm: 'MD', modul: 'MD_DAILY_RPT', actions: ['view'] }];
const manager = { role_id: 4, name: 'Market Data Manager', is_full: false, active: true };
const managerPerms = [{ role_id: 4, systm: 'MD', modul: 'MD_DAILY_RPT', actions: ['view', 'export'] }];

const access = (over = {}) => buildAccess({
  usrid: 'XX', active: true, userCompanies: ['1'], allCompanies: ['1', '2', '4'], ...over,
});

test('nothing granted = nothing allowed', () => {
  const a = access();
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'view'), false);
  assert.deepEqual(a.entries(), []);
});

test('view without export: report allowed, download refused', () => {
  const a = access({ roles: [{ ...viewer, compc: '1' }], rolePerms: viewerPerms });
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'view'), true);
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'export'), false);
});

test('a user block overrides the role', () => {
  const a = access({
    roles: [{ ...manager, compc: '*' }], rolePerms: managerPerms,
    userPerms: [{ compc: '*', systm: 'MD', modul: 'MD_DAILY_RPT', type: 'B', actions: ['export'] }],
  });
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'view'), true);
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'export'), false);
  assert.ok(a.entries().some((e) => e.action === 'export' && e.blocked));
});

test('a block in one company leaves the others', () => {
  const a = access({
    userCompanies: ['1', '2'], roles: [{ ...viewer, compc: '*' }], rolePerms: viewerPerms,
    userPerms: [{ compc: '2', systm: 'MD', modul: 'MD_DAILY_RPT', type: 'B', actions: ['view'] }],
  });
  assert.deepEqual(a.companiesFor('MD', 'MD_DAILY_RPT', 'view'), ['1']);
});

test('company scope: only the companies assigned to the user', () => {
  const a = access({ userCompanies: ['1'], roles: [{ ...viewer, compc: '*' }], rolePerms: viewerPerms });
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'view', '1'), true);
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'view', '2'), false);
  // A role assigned for a company the user does not hold gives nothing.
  const b = access({ userCompanies: ['1'], roles: [{ ...viewer, compc: '2' }], rolePerms: viewerPerms });
  assert.equal(b.can('MD', 'MD_DAILY_RPT', 'view'), false);
});

test('the same role can cover one company for one user and several for another', () => {
  const one = access({ userCompanies: ['1', '2'], roles: [{ ...viewer, compc: '1' }], rolePerms: viewerPerms });
  const two = access({ userCompanies: ['1', '2'], roles: [{ ...viewer, compc: '*' }], rolePerms: viewerPerms });
  assert.deepEqual(one.companiesFor('MD', 'MD_DAILY_RPT', 'view'), ['1']);
  assert.deepEqual(two.companiesFor('MD', 'MD_DAILY_RPT', 'view').sort(), ['1', '2']);
});

test('inactive employee or disabled account has no access', () => {
  const a = access({ active: false, roles: [{ ...viewer, compc: '*' }], rolePerms: viewerPerms });
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'view'), false);
  const f = access({ active: false, roles: [{ role_id: 1, name: 'HRMS Admin', is_full: true, active: true, compc: '*' }] });
  assert.equal(f.full, false);
  assert.equal(f.can('HA', 'HA_ROLES', 'edit'), false);
});

test('a deactivated role gives nothing', () => {
  const a = access({ roles: [{ ...viewer, active: false, compc: '*' }], rolePerms: viewerPerms });
  assert.equal(a.can('MD', 'MD_DAILY_RPT', 'view'), false);
});

test('full admin has everything in every company', () => {
  const a = access({ roles: [{ role_id: 1, name: 'HRMS Admin', is_full: true, active: true, compc: '*' }] });
  assert.equal(a.full, true);
  assert.equal(a.can('HA', 'HA_ROLES', 'edit', '4'), true);
  assert.equal(a.can('MD', 'MD_MASTERS', 'add', '2'), true);
  assert.deepEqual(a.rightsMap([{ systm: 'HA', modul: 'HA_ROLES', actions: ['view', 'add', 'edit'] }]), {
    'HA.HA_ROLES': ['view', 'add', 'edit'],
  });
});

test('removing a right: the next read sees it gone (no cache)', () => {
  const before = access({ roles: [{ ...viewer, compc: '*' }], rolePerms: viewerPerms });
  const after = access({ roles: [], rolePerms: [] });
  assert.equal(before.can('MD', 'MD_DAILY_RPT', 'view'), true);
  assert.equal(after.can('MD', 'MD_DAILY_RPT', 'view'), false);
});

test('an admin cannot give rights they do not have', () => {
  const actor = access({ roles: [{ ...viewer, compc: '1' }], rolePerms: viewerPerms });
  assert.deepEqual(missingRights(actor, [{ systm: 'MD', modul: 'MD_DAILY_RPT', actions: ['view'] }]), []);
  assert.deepEqual(missingRights(actor, [{ systm: 'MD', modul: 'MD_DAILY_RPT', actions: ['view', 'export'] }]),
    ['MD.MD_DAILY_RPT:export']);
  // Holding it in company 1 does not let you give it in company 2.
  assert.deepEqual(missingRights(actor, [{ systm: 'MD', modul: 'MD_DAILY_RPT', actions: ['view'] }], ['2']),
    ['MD.MD_DAILY_RPT:view']);
});

test('cleanPerms keeps only real screens and their actions', () => {
  const catalog = { screens: [{ systm: 'MD', modul: 'MD_DAILY_RPT', name: 'Daily', actions: ['view', 'export'] }] };
  const ok = cleanPerms(catalog, [{ systm: 'md', modul: 'md_daily_rpt', actions: ['view'] }]);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.perms[0].modul, 'MD_DAILY_RPT');
  assert.match(cleanPerms(catalog, [{ systm: 'MD', modul: 'NOPE', actions: ['view'] }]).errors[0], /Unknown screen/);
  assert.match(cleanPerms(catalog, [{ systm: 'MD', modul: 'MD_DAILY_RPT', actions: ['delete'] }]).errors[0], /not available/);
});

test('action columns map to action names', () => {
  assert.deepEqual(actionsOfRow({ QUERY: 'Y', PRINT: 'Y', INSRT: null, APPRV: 'N' }), ['view', 'export']);
});

const mockRes = () => {
  const res = { statusCode: 200, body: null, locals: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
};

test('without RBAC_ENABLED (sysnovix) the RBAC routes do not exist', async () => {
  assert.notEqual(process.env.RBAC_ENABLED, 'true');
  let called = false;
  const r1 = mockRes();
  requireRbac({}, r1, () => { called = true; });
  assert.equal(r1.statusCode, 404);
  const r2 = mockRes();
  await requirePermission('MD', 'MD_DAILY_RPT', 'view')({ headers: {}, query: {} }, r2, () => { called = true; });
  assert.equal(r2.statusCode, 404);
  assert.equal(called, false);
});
