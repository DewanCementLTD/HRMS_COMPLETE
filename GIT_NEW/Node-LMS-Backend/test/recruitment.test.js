import { test } from 'node:test';
import assert from 'node:assert/strict';
import { topCandidatesQuerySchema } from '../src/models/recruitment.schema.js';

test('top candidates: top_k=0 (every applicant) and more than 200 are allowed', () => {
  const ok = (q) => topCandidatesQuerySchema.safeParse({ query: q }).success;
  assert.ok(ok({}));
  assert.ok(ok({ top_k: '0' }));
  assert.ok(ok({ top_k: '283' }));
  assert.ok(!ok({ top_k: '-1' }));
  assert.ok(!ok({ top_k: 'all' }));
});
