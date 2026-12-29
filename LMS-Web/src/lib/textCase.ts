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
  "II", "III", "IV", "VI", "VII", "VIII", "IX", "XI", "XII", "UAE", "USA", "UK", "KPK", "AJK",
]);

const capWord = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/**
 * "HAMMAD ALI" -> "Hammad Ali", "NIDA UL-HAQ" -> "Nida Ul-Haq", "HR DEPARTMENT" -> "HR Department".
 * Text that already mixes upper and lower case is left as typed, and so is any
 * word with a digit (codes such as A-400 or C-1/3).
 */
export function nameCase(s: string): string {
  if (!/[A-Za-z]/.test(s)) return s;
  const hasUpper = /[A-Z]/.test(s), hasLower = /[a-z]/.test(s);
  if (hasUpper && hasLower) return s;
  return s.replace(/\S+/g, (word) => {
    if (/\d/.test(word) || word.includes("@")) return word;
    return word.replace(/[A-Za-z]+/g, (run) => (KEEP_UPPER.has(run.toUpperCase()) ? run.toUpperCase() : capWord(run)));
  });
}

// Keys whose string values are names of people, places or units.
const NAME_KEYS = new Set([
  "name", "fhname", "department", "designation", "location", "branch", "company", "city", "qualification",
  "reporting_officer", "hod", "hod1", "hod2", "market", "retailer", "religion", "desg_desc", "desig_desc", "fhname1",
]);
const NOT_NAME_KEYS = new Set([
  "file_name", "filename", "screenshot_filename", "user_name", "username", "login_name", "host_name",
  "table_name", "column_name", "doc_name", "unit_name", "other_brand_name", "display_name",
]);
const isNameKey = (k: string) => !NOT_NAME_KEYS.has(k) && (NAME_KEYS.has(k) || k.endsWith("_name"));

/** A copy of an API answer with `nameCase` applied to the name fields, at any depth. */
export function caseData<T>(v: T): T {
  if (Array.isArray(v)) return v.map(caseData) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      out[k] = typeof x === "string" && isNameKey(k) ? nameCase(x) : caseData(x);
    }
    return out as T;
  }
  return v;
}
