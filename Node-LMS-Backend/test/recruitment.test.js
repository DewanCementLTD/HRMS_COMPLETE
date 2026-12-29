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

test('Gemini 429 on every attempt is flagged as quota; a permanent error is not', async () => {
  const { evaluateCv, _setClientForTest } = await import('../src/services/cvEvaluator.service.js');
  const failWith = (status, msg) => ({ models: { generateContent: async () => { const e = new Error(msg); e.status = status; throw e; } } });
  try {
    _setClientForTest(failWith(429, 'RESOURCE_EXHAUSTED quota exceeded, retryDelay: "0s"'));
    await assert.rejects(evaluateCv('cv', 'jd', null), (e) => e.quota === true);
    _setClientForTest(failWith(404, 'NOT_FOUND model'));
    await assert.rejects(evaluateCv('cv', 'jd', null), (e) => !e.quota);
  } finally {
    _setClientForTest(null);
  }
});
