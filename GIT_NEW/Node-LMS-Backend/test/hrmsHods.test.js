import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateEmployeeSchema, createEmployeeSchema } from '../src/models/hrms.schema.js';

const base = { name: 'A', mobile: '03001112222', unit_id: 1, user_paswd: 'Passw0rd!x', location: '1' };
const req = (body) => ({ params: { empcode: '1.1' }, query: { admin_card_no: '1' }, body: { ...base, ...body } });

test('HOD 1 and HOD 2 cannot be the same person (any mobile format)', () => {
  const r = updateEmployeeSchema.safeParse(req({ hod1: 3001234567, hod2: 923001234567 }));
  assert.equal(r.success, false);
  assert.match(r.error.issues[0].message, /HOD2 cannot be the same person as HOD1/);
  const c = createEmployeeSchema.safeParse({ query: { admin_card_no: '1' }, body: { ...base, hod1: 3001234567, hod3: 3001234567 } });
  assert.equal(c.success, false);
});

test('different or cleared HODs pass', () => {
  assert.equal(updateEmployeeSchema.safeParse(req({ hod1: 3001234567, hod2: 3009999999 })).success, true);
  assert.equal(updateEmployeeSchema.safeParse(req({ hod1: 3001234567, hod2: '' })).success, true);
});
