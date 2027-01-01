// Initcap for PDFs and CSVs made on the server. Same rules as initCap in
// LMS-Web/src/lib/textCase.ts: change both together.

const KEEP_UPPER = new Set([
  "HR", "IT", "PF", "GM", "AGM", "DGM", "CEO", "CFO", "COO", "CTO", "MD", "HOD", "QC", "QA", "EHS", "HSE",
  "MIS", "ERP", "SAP", "ID", "CNIC", "NIC", "NTN", "EOBI", "YDC", "DCL", "DHCL", "MBA", "BBA", "ACCA", "ICMA",
  "ACMA", "CA", "MCS", "BCS", "BSCS", "PHD", "LLB", "MBBS", "DAE", "SSC", "HSC", "FSC", "ICS", "IBA",
  "HRMS", "LMS", "GPS", "PDF", "CSV", "CV", "AI", "GPA", "CGPA", "OTP", "URL", "FPO", "ATDT", "NBFC", "KPI", "ZIP", "RBAC", "CMT", "OT", "FY", "YTD",
  "II", "III", "IV", "VI", "VII", "VIII", "IX", "XI", "XII", "UAE", "USA", "UK", "KPK", "AJK", "MCB", "HBL", "UBL", "NBP", "ABL", "DHA",
]);

// E-mails, links, file names, and codes with a digit or underscore are never re-cased.
const isCode = (w) => /[@_\\\d]|:\/\/|^www\.|\.(pdf|docx?|xlsx?|csv|png|jpe?g|webp|zip|com|pk)\W*$/i.test(w);
const capWord = (w) => w.charAt(0) + w.slice(1).toLowerCase();

// Short words that are not abbreviations, so they lose their capitals too.
const SHORT_WORDS = new Set((
  "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC MON TUE WED THU FRI SAT SUN " +
  "A ALL AND ANY AS AT BY DAY FOR FROM IN IS NEW NO NOT OF OFF ON OR OUT THE TO YES MR MRS MS DR LTD PVT PAY TAX NET DUE PER JOB AGE SON ALI NUR ZIA DIN"
).split(" "));

/** "Leave balance" -> "Leave Balance", "HALF DAY" -> "Half Day", "HR" stays. */
export const initCap = (text) => String(text ?? '').replace(/[^\s,"()]+/g, (word, at, all) => (isCode(word) || /\w\($/.test(all.slice(at < 2 ? 0 : at - 2, at)) ? word : word
  .replace(/[A-Za-z]+/g, (run) => (run === run.toUpperCase() && !KEEP_UPPER.has(run) && (run.length > 3 || SHORT_WORDS.has(run)) ? capWord(run) : run))
  .replace(/(^|[^A-Za-z'’.])([a-z])/g, (_, before, c) => before + c.toUpperCase())));

/** Makes a pdfkit document draw, and measure, all its text in initcap. */
export const initCapDoc = (doc) => {
  for (const fn of ['text', 'widthOfString', 'heightOfString']) {
    const original = doc[fn].bind(doc);
    doc[fn] = (text, ...rest) => original(initCap(text), ...rest);
  }
  return doc;
};
