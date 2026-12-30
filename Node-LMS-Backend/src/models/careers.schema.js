import { z } from 'zod';

// Fields of the Pre-Employment Application Form (1-3 Pre EmployeeInformationForm.docx).
// Only name, email, mobile and the declaration are mandatory — the existing
// recruitment module requires nothing more.
const s = (n) => z.string().trim().max(n).optional().nullable();
// Years of experience: blank, "Fresh"/"fresher"/"nil"/"none" (= 0) or a number 0-60 with up to 1 decimal.
// Kept as a string ("1.5") because the stored form has always held strings.
const NO_EXPERIENCE = /^(fresh|fresher|nil|none)$/i;
export const YEARS_MESSAGE = 'enter a number of years, e.g. 0 or 1.5';
const years = z.preprocess(
  (v) => {
    if (v === null || v === undefined) return null;
    const t = String(v).trim();
    if (!t) return null;
    return NO_EXPERIENCE.test(t) ? '0' : t;
  },
  z.string()
    .regex(/^\d{1,2}(\.\d)?$/, YEARS_MESSAGE)
    .refine((v) => Number(v) <= 60, 'enter a number of years from 0 to 60')
    .transform((v) => String(Number(v)))
    .nullable().optional(),
);
const yn = z.object({ answer: z.enum(['Y', 'N']).optional().nullable(), details: s(1000) }).optional().nullable();

export const DECLARATION_KEYS = [
  'service_bond', 'army_reservist', 'illness', 'convicted', 'terminated',
  'disciplinary', 'applied_before', 'employed_before', 'relative_working',
];

export const careersApplySchema = z.object({
  job_id: z.coerce.number().int().positive(),
  upload_token: z.string().trim().min(1, 'Please upload your CV'),
  cv_file_name: s(255),
  source: s(60),
  form: z.object({
    // Personal
    name: z.string().trim().min(2, 'Name is required').max(200),
    father_name: s(200),
    marital_status: s(30),
    cnic: z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, 'CNIC must be 13 digits (e.g. 42101-1234567-1)').optional().nullable().or(z.literal('')),
    dob: s(20),
    eobi_no: s(40),
    gender: s(20),
    nationality: s(60),
    religion: s(60),
    blood_group: s(10),
    // Contact
    mobile: z.string().trim().regex(/^\+?[\d\s-]{7,20}$/, 'Enter a valid mobile number'),
    landline: s(30),
    email: z.string().trim().max(200).email('Enter a valid email address'),
    current_address: s(500),
    permanent_address: s(500),
    city: s(100),
    linkedin: s(300),
    portfolio: s(300),
    // Professional
    current_designation: s(200),
    current_company: s(200),
    total_experience_years: years,
    relevant_experience_years: years,
    non_relevant_experience_years: years,
    summary: s(4000),
    skills: z.array(z.string().trim().max(100)).max(40).optional().nullable(),
    languages: s(300),
    certifications: s(1000),
    education: z.array(z.object({
      level: s(40), degree: s(300), institution: s(300), year: s(20), grade: s(30),
    })).max(10).optional().nullable(),
    trainings: z.array(z.object({
      title: s(200), institute: s(200), duration: s(60), year: s(20),
    })).max(10).optional().nullable(),
    experience: z.array(z.object({
      organization: s(300), designation: s(200), start_date: s(40), end_date: s(40), reason_for_leaving: s(500),
    })).max(15).optional().nullable(),
    // People
    next_of_kin: z.object({ name: s(200), relation: s(60), landline: s(30), mobile: s(30) }).optional().nullable(),
    emergency_contacts: z.array(z.object({ name: s(200), relation: s(60), landline: s(30), mobile: s(30) })).max(2).optional().nullable(),
    references: z.array(z.object({ name: s(200), designation_department: s(200), organization_address: s(400), mobile: s(30) })).max(2).optional().nullable(),
    // Yes/No questions
    declarations: z.object(Object.fromEntries(DECLARATION_KEYS.map((k) => [k, yn]))).optional().nullable(),
    declaration_accepted: z.literal(true, { message: 'Please confirm the declaration' }),
  }),
});

// ------------------------------------------------------------------
// 422 for candidates: the field's name plus a plain message.
// ------------------------------------------------------------------
const LABELS = {
  job_id: 'Position', upload_token: 'CV', cv_file_name: 'CV file name', source: 'Source',
  name: 'Full name', father_name: "Father's / husband's name", marital_status: 'Marital status', cnic: 'CNIC',
  dob: 'Date of birth', eobi_no: 'EOBI no.', gender: 'Gender', nationality: 'Nationality', religion: 'Religion',
  blood_group: 'Blood group', mobile: 'Mobile no.', landline: 'Landline no.', email: 'Email address',
  current_address: 'Current address', permanent_address: 'Permanent address', city: 'City',
  linkedin: 'LinkedIn profile', portfolio: 'Portfolio / website', current_designation: 'Current / last designation',
  current_company: 'Current / last company', total_experience_years: 'Total experience',
  relevant_experience_years: 'Relevant experience', non_relevant_experience_years: 'Non-relevant experience',
  summary: 'Summary', skills: 'Skills', languages: 'Languages', certifications: 'Certifications',
  education: 'Education', trainings: 'Training', experience: 'Experience', next_of_kin: 'Next of kin',
  emergency_contacts: 'Emergency contact', references: 'Reference', declarations: 'Declarations',
  declaration_accepted: 'Declaration',
};
const formPath = (path) => (path[0] === 'form' ? path.slice(1) : path);

/** ["form","education",1,"degree"] -> "Education 2, degree". */
export const fieldLabel = (path) => {
  const out = [];
  formPath(path).forEach((k, i) => {
    if (typeof k === 'number' && out.length) out[out.length - 1] += ` ${k + 1}`;
    else out.push(i === 0 ? (LABELS[k] ?? String(k).replace(/_/g, ' ')) : String(k).replace(/_/g, ' '));
  });
  return out.join(', ') || 'Form';
};

// Zod's own wording ("Too big: expected string to have <=10 characters") reads badly; our messages are kept.
const ZOD_DEFAULT = /^(Too (big|small)|Invalid (input|option|string|type|value))\b/;
const plainMessage = (i) => {
  if (!ZOD_DEFAULT.test(i.message)) return i.message.charAt(0).toLowerCase() + i.message.slice(1);
  if (i.code === 'too_big') return i.origin === 'array' ? `too many rows (at most ${i.maximum})` : `too long (at most ${i.maximum} characters)`;
  if (i.code === 'too_small') return 'this is required';
  if (i.code === 'invalid_type') return i.message.includes('received undefined') ? 'this is required' : 'this value is not valid';
  if (i.code === 'invalid_value') return 'choose one of the options';
  return 'this value is not valid';
};

/** Zod issues -> { detail, field, errors }. detail names the first field; errors maps each field path to its message. */
export const formIssues = (issues) => {
  const errors = {};
  for (const i of issues) {
    const key = formPath(i.path).join('.');
    if (!(key in errors)) errors[key] = plainMessage(i);
  }
  const first = issues[0];
  if (!first) return { detail: 'Please check the form.', field: null, errors };
  const field = formPath(first.path).join('.');
  return { detail: `${fieldLabel(first.path)}: ${errors[field]}`, field, errors };
};

export const portalConfigSchema = z.object({
  body: z.object({
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/, 'Use lowercase letters, digits and dashes (e.g. dewan-cement)'),
    enabled: z.boolean(),
    display_name: z.string().trim().max(200).optional().nullable(),
    careers_url: z.string().trim().max(400).url('Careers website must be a full URL').optional().nullable().or(z.literal('')),
    portal_url: z.string().trim().max(400).url('Portal URL must be a full URL').optional().nullable().or(z.literal('')),
    source_label: z.string().trim().max(100).optional().nullable(),
  }),
});

export const jobPortalSchema = z.object({
  body: z.object({ published: z.boolean() }),
});
