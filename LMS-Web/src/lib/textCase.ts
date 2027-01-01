/**
 * Display casing for data from the database (names, departments, places).
 * Only the screen changes: values are never written back in this form.
 * Edit forms ask for the raw value (apiRequest's `raw` option).
 */

// Short words that stay upper case: departments, posts, documents, companies.
const KEEP_UPPER = new Set([
  "HR", "IT", "PF", "GM", "AGM", "DGM", "CEO", "CFO", "COO", "CTO", "MD", "HOD", "QC", "QA", "EHS", "HSE",
  "MIS", "ERP", "SAP", "ID", "CNIC", "NIC", "NTN", "EOBI", "YDC", "DCL", "DHCL", "MBA", "BBA", "ACCA", "ICMA",
  "ACMA", "CA", "MCS", "BCS", "BSCS", "PHD", "LLB", "MBBS", "DAE", "SSC", "HSC", "FSC", "ICS", "IBA",
  "HRMS", "LMS", "GPS", "PDF", "CSV", "CV", "AI", "GPA", "CGPA", "OTP", "URL", "FPO", "ATDT", "NBFC", "KPI", "ZIP", "RBAC", "CMT", "OT", "FY", "YTD",
  "II", "III", "IV", "VI", "VII", "VIII", "IX", "XI", "XII", "UAE", "USA", "UK", "KPK", "AJK", "MCB", "HBL", "UBL", "NBP", "ABL", "DHA",
]);

const capWord = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

// E-mails, links, file names, and codes with a digit or underscore are never re-cased.
const isCode = (w: string) => /[@_\\\d]|:\/\/|^www\.|\.(pdf|docx?|xlsx?|csv|png|jpe?g|webp|zip|com|pk)\W*$/i.test(w);

/**
 * "HAMMAD ALI" -> "Hammad Ali", "NIDA UL-HAQ" -> "Nida Ul-Haq", "HR DEPARTMENT" -> "HR Department",
 * "ALI raza" -> "Ali Raza". Each word is judged by itself: one that mixes upper and
 * lower case (McDonald) and codes (A-400, C-1/3) stay as typed.
 */
export function nameCase(s: string): string {
  const mixed = /[A-Z]/.test(s) && /[a-z]/.test(s);
  return s.replace(/\S+/g, (word) => (isCode(word) ? word : word.replace(/[A-Za-z]+/g, (run, at: number) => {
    const upper = run === run.toUpperCase();
    if (!upper && run !== run.toLowerCase()) return run;
    if (KEEP_UPPER.has(run.toUpperCase()) && (upper || !mixed)) return run.toUpperCase();
    // "Ali's": the s after an apostrophe is not a word of its own ("D'SOUZA" is).
    if (!upper && run.length === 1 && /['’]/.test(word[at - 1] ?? "")) return run;
    return capWord(run);
  })));
}

// Short words that are not abbreviations, so they lose their capitals too.
const SHORT_WORDS = new Set((
  "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC MON TUE WED THU FRI SAT SUN " +
  "A ALL AND ANY AS AT BY DAY FOR FROM IN IS NEW NO NOT OF OFF ON OR OUT THE TO YES MR MRS MS DR LTD PVT PAY TAX NET DUE PER JOB AGE SON ALI NUR ZIA DIN"
).split(" "));

/**
 * Initcap for text CSS cannot reach (pop-ups, CSV, print windows): "Leave balance" -> "Leave Balance".
 * "record(s)" keeps its small s. Words on the screen get this from `text-transform` in globals.css.
 */
export function initCap(s: string): string {
  return s.replace(/[^\s,"()]+/g, (word, at: number, all: string) => (isCode(word) || /\w\($/.test(all.slice(at < 2 ? 0 : at - 2, at)) ? word : word
    .replace(/[A-Za-z]+/g, (run) => (run === run.toUpperCase() && !KEEP_UPPER.has(run) && (run.length > 3 || SHORT_WORDS.has(run)) ? capWord(run) : run))
    .replace(/(^|[^A-Za-z'’.])([a-z])/g, (_, before: string, c: string) => before + c.toUpperCase())));
}

// Keys whose string values are names of people, places or units.
const NAME_KEYS = new Set([
  "name", "fhname", "department", "designation", "location", "branch", "company", "city", "qualification",
  "job_title", "leave_desc", "allowance_desc", "deduction_desc", "loan_desc", "tax_desc", "shift_desc", "emp_type", "brnchnm", "bnkname",
  "reporting_officer", "hod", "hod1", "hod2", "market", "retailer", "religion", "desg_desc", "desig_desc", "fhname1",
]);
const NOT_NAME_KEYS = new Set([
  "file_name", "filename", "screenshot_filename", "user_name", "username", "login_name", "host_name",
  "table_name", "column_name", "doc_name", "unit_name", "other_brand_name", "display_name",
]);
const isNameKey = (k: string) => !NOT_NAME_KEYS.has(k) && (NAME_KEYS.has(k) || k.endsWith("_name"));

// Payroll periods, under many keys: "AUG - 2026" -> "Aug - 2026".
const periodCase = (s: string) =>
  s.replace(/^([A-Z])([A-Z]{2})(?=\s*-\s*\d{2,4}\b)/, (_, a: string, b: string) => a + b.toLowerCase());

/** A copy of an API answer with `nameCase` applied to the name fields, at any depth. */
export function caseData<T>(v: T): T {
  if (Array.isArray(v)) return v.map(caseData) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      out[k] = typeof x === "string" && isNameKey(k) ? nameCase(x) : typeof x === "string" ? periodCase(x) : caseData(x);
    }
    return out as T;
  }
  return v;
}
