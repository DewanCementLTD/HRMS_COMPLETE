import test from 'node:test';
import assert from 'node:assert/strict';
import { initCap } from '../src/utils/initCap.js';

test('every word starts with a capital; abbreviations, codes, e-mails and file names stay', () => {
  for (const [input, want] of [
    ['Date of birth', 'Date Of Birth'], ['HALF DAY', 'Half Day'], ['HR & EOBI no.', 'HR & EOBI No.'],
    ["employee's year-end review", "Employee's Year-End Review"], ['incomplete (no check-out)', 'Incomplete (No Check-Out)'],
    ['"Name",ali@x.com,leave status\r\nlate', '"Name",ali@x.com,Leave Status\r\nLate'],
    ['see Applicants.csv', 'See Applicants.csv'], ['001_ali_raza', '001_ali_raza'], ['A-400', 'A-400'], ['3 record(s) found', '3 Record(s) Found'],
    ['https://x.com/a', 'https://x.com/a'], ['\u062e\u0648\u0627\u062c\u06c1 ali', '\u062e\u0648\u0627\u062c\u06c1 Ali'], [null, ''],
  ]) assert.equal(initCap(input), want);
});
