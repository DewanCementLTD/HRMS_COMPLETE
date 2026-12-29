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

test('AI recommendation: always one of Hire / Interview / Consider / Reject', async () => {
  const { canonicalRecommendation: c, RECOMMENDATIONS } = await import('../src/services/cvEvaluator.service.js');
  assert.deepEqual(RECOMMENDATIONS, ['Hire', 'Interview', 'Consider', 'Reject']);
  const cases = {
    Hire: 'Hire', hire: 'Hire', Shortlist: 'Hire', 'Strong Hire': 'Hire', 'Strong Candidate': 'Hire',
    'Strong Match': 'Hire', 'Strong Fit': 'Hire', 'Strongly Recommend': 'Hire', 'Strongly Consider': 'Consider',
    'Interview with caution': 'Interview', 'Consider for Junior role': 'Consider', Overqualified: 'Consider', Conditional: 'Consider',
    Interview: 'Interview', 'Consider for Interview': 'Interview', 'Recommended for interview': 'Interview',
    Consider: 'Consider', Hold: 'Consider', Borderline: 'Consider', Review: 'Consider',
    'Consider for Future': 'Consider', 'Review for alternative senior roles': 'Consider', Maybe: 'Consider',
    Reject: 'Reject', 'Not Suitable': 'Reject', 'not recommended': 'Reject',
  };
  for (const [input, want] of Object.entries(cases)) assert.equal(c(input), want, input);
  assert.equal(c(null), null);
  assert.equal(c('  '), null);
});
