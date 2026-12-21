import { z } from 'zod';

// Fields of the Pre-Employment Application Form (1-3 Pre EmployeeInformationForm.docx).
// Only name, email, mobile and the declaration are mandatory — the existing
// recruitment module requires nothing more.
const s = (n) => z.string().trim().max(n).optional().nullable();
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
    total_experience_years: s(10),
    relevant_experience_years: s(10),
    non_relevant_experience_years: s(10),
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
