import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

import { initCap } from '../utils/initCap.js';
import { logger } from '../utils/logger.js';

// ---------------------------------------------------------------------------
// Form.pdf and AI_Evaluation.pdf for the recruitment "Download all" export.
//
// FIELDS / TABLES / DECLARATIONS are a port of formSections in
// LMS-Web/src/app/(auth)/hrms/CareersPortalAdmin.tsx (the web's Print form):
// same labels, same order. If that changes, change this with it.
// ---------------------------------------------------------------------------

const str = (v) => (v === null || v === undefined ? '' : String(v));
const rows = (v) => (Array.isArray(v) ? v.filter((r) => r && typeof r === 'object') : []);

const DECLARATIONS = {
  service_bond: 'Under service bond with current employer',
  army_reservist: 'Reservist in the Army',
  illness: 'Disease / chronic illness / disability affecting work',
  convicted: 'Convicted for any criminal offence',
  terminated: 'Terminated in any previous employment',
  disciplinary: 'Disciplinary action in previous employment',
  applied_before: 'Previously applied / interviewed here',
  employed_before: 'Previously employed here / group company',
  relative_working: 'Relative working in the company / group',
};

/** The form as plain sections: fields [label, value] (blank ones kept) and tables. */
export const formSections = (f) => {
  const kin = f.next_of_kin || {};
  const decl = f.declarations || {};
  const contact = ['Name', 'Relation', 'Landline', 'Mobile'];
  const contactRow = (r) => [r.name, r.relation, r.landline, r.mobile].map(str);
  return {
    fields: [
      ['Applied for', f.job_title], ['Name', f.name], ["Father's / Husband's name", f.father_name],
      ['Marital status', f.marital_status], ['CNIC', f.cnic], ['Date of birth', f.dob], ['EOBI No.', f.eobi_no],
      ['Gender', f.gender], ['Nationality', f.nationality], ['Religion', f.religion], ['Blood group', f.blood_group],
      ['Mobile', f.mobile], ['Landline', f.landline], ['Email', f.email], ['City', f.city],
      ['Current address', f.current_address], ['Permanent address', f.permanent_address],
      ['LinkedIn', f.linkedin], ['Portfolio', f.portfolio],
      ['Current designation', f.current_designation], ['Current company', f.current_company],
      ['Total experience (yrs)', f.total_experience_years],
      ['Relevant / non-relevant (yrs)', [f.relevant_experience_years, f.non_relevant_experience_years].filter(Boolean).join(' / ')],
      ['Skills', Array.isArray(f.skills) ? f.skills.join(', ') : ''],
      ['Languages', f.languages], ['Certifications', f.certifications], ['Summary', f.summary],
    ].map(([k, v]) => [k, str(v)]),
    tables: [
      { title: 'Education', head: ['Qualification', 'Degree / Certificate', 'Institution', 'Year', 'GPA / %'],
        body: rows(f.education).map((r) => [r.level, r.degree, r.institution, r.year, r.grade].map(str)) },
      { title: 'Training(s) completed', head: ['Title', 'Institute', 'Duration', 'Year'],
        body: rows(f.trainings).map((r) => [r.title, r.institute, r.duration, r.year].map(str)) },
      { title: 'Experience', head: ['Organization', 'Designation', 'Start', 'End', 'Reason for leaving'],
        body: rows(f.experience).map((r) => [r.organization, r.designation, r.start_date, r.end_date, r.reason_for_leaving].map(str)) },
      { title: 'Next of kin', head: contact, body: [contactRow(kin)].filter((r) => r.some(Boolean)) },
      { title: 'In case of emergency', head: contact, body: rows(f.emergency_contacts).map(contactRow) },
      { title: 'Professional references', head: ['Name', 'Designation & Dept.', 'Organization & Address', 'Mobile'],
        body: rows(f.references).map((r) => [r.name, r.designation_department, r.organization_address, r.mobile].map(str)) },
      { title: 'Declarations', head: ['Question', 'Answer', 'Details'],
        body: Object.entries(DECLARATIONS).map(([k, label]) => [
          label, { Y: 'Yes', N: 'No' }[decl[k]?.answer] ?? '-', str(decl[k]?.details)]) },
    ],
  };
};

// ── Fonts ────────────────────────────────────────────────────────────
// Arial ships with Windows and covers Latin and Arabic script, Urdu letters included.
const FONT_DIR = path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts');
const ARIAL = { regular: path.join(FONT_DIR, 'arial.ttf'), bold: path.join(FONT_DIR, 'arialbd.ttf') };
const hasArial = fs.existsSync(ARIAL.regular) && fs.existsSync(ARIAL.bold);
if (!hasArial) logger.warn(`[EXPORT] ${ARIAL.regular} not found: Urdu text in export PDFs is replaced by a note`);

const RTL = '\\u0590-\\u065F\\u066A-\\u06EF\\u06FA-\\u08FF\\u200C\\u200D\\uFB1D-\\uFDFF\\uFE70-\\uFEFC';
const IS_RTL = new RegExp(`[${RTL}]`);
const NOT_LATIN = /[^\x00-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]+/g;
// A run of Arabic letters, one Urdu digit, spaces, or anything else. Urdu digits
// stand alone because the font engine would reverse a run of them.
const PIECES = new RegExp(`[${RTL}]+|[\\u0660-\\u0669\\u06F0-\\u06F9]|\\s+|[^\\s${RTL}\\u0660-\\u0669\\u06F0-\\u06F9]+`, 'g');

/**
 * Pieces of one line in the order they appear on the page, left to right.
 * pdfkit shapes an Arabic word correctly but always places words left to right.
 * shortcut: simplified bidi (words, not the full Unicode algorithm); enough for form answers.
 */
export const visualOrder = (line) => {
  const items = (line.match(PIECES) ?? []).map((text) => ({
    text, dir: IS_RTL.test(text) ? 'rtl' : /[\p{L}\p{N}]/u.test(text) ? 'ltr' : null,
  }));
  const base = items.find((i) => i.dir)?.dir ?? 'ltr';
  // Spaces and punctuation belong to the run around them, otherwise to the line.
  items.forEach((it, n) => {
    if (it.dir) return;
    const next = items.slice(n + 1).find((i) => i.dir)?.dir ?? base;
    const prev = items[n - 1]?.dir ?? items[n - 1]?.run ?? base;
    it.run = prev === next ? next : base;
  });
  const runs = [];
  for (const it of items) {
    const dir = it.dir ?? it.run;
    if (runs.at(-1)?.dir === dir) runs.at(-1).items.push(it.text);
    else runs.push({ dir, items: [it.text] });
  }
  if (base === 'rtl') runs.reverse();
  return { rtl: base === 'rtl', pieces: runs.flatMap((r) => (r.dir === 'rtl' ? r.items.reverse() : r.items)) };
};

const printable = (v) => {
  const s = initCap(str(v)).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\x00-\x09\x0B-\x1F\x7F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  return hasArial ? s : s.replace(NOT_LATIN, '[see Applicants.csv]');
};

const lineWidth = (doc, line) => (line.match(PIECES) ?? []).reduce((w, p) => w + doc.widthOfString(p), 0);

/** Text -> lines that fit `width` in the current font; a word wider than that is cut. */
const wrap = (doc, text, width) => {
  const out = [];
  const space = doc.widthOfString(' ');
  for (const para of printable(text).split('\n')) {
    let line = null;
    let used = 0;
    for (let word of para.split(' ')) {
      let w = lineWidth(doc, word);
      if (line !== null && used + space + w <= width) { line += ` ${word}`; used += space + w; continue; }
      if (line !== null) out.push(line);
      while (w > width && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && lineWidth(doc, word.slice(0, n)) > width) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
        w = lineWidth(doc, word);
      }
      line = word;
      used = w;
    }
    out.push(line);
  }
  return out;
};

const drawLine = (doc, line, x, y, width, align = 'left') => {
  const { rtl, pieces } = visualOrder(line);
  const w = lineWidth(doc, line);
  let cx = align === 'center' ? x + (width - w) / 2 : rtl ? x + width - w : x;
  for (const p of pieces) {
    if (p.trim()) doc.text(p, cx, y, { lineBreak: false });
    cx += doc.widthOfString(p);
  }
};

// ── Page writer ──────────────────────────────────────────────────────
const MARGIN = 36;
const SIZE = 9;
const LINE = 12;
const PAD = 4;

/** `content` is everything the PDF will show: Arial is loaded (~100 ms) only when it has non-Latin text. */
const startDoc = (title, content) => {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Title: title } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (b) => chunks.push(b));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const fonts = hasArial && JSON.stringify(content).search(NOT_LATIN) >= 0 ? ARIAL : { regular: 'Helvetica', bold: 'Helvetica-Bold' };
  const W = doc.page.width - MARGIN * 2;
  const bottom = doc.page.height - MARGIN;
  let y = MARGIN;
  const font = (bold, size = SIZE) => doc.font(bold ? fonts.bold : fonts.regular).fontSize(size).fillColor('#111111');
  const room = (h) => { if (y + h > bottom) { doc.addPage(); y = MARGIN; } };

  const paragraph = (text, { bold = false, size = SIZE, align = 'left', width = W } = {}) => {
    font(bold, size);
    const lh = size * 1.35;
    for (const l of wrap(doc, text, width)) { room(lh); drawLine(doc, l, MARGIN, y, width, align); y += lh; }
  };
  const heading = (text) => {
    room(18 + 2 * LINE + PAD * 2);
    y += 8;
    doc.rect(MARGIN, y, W, 17).fill('#eeeeee');
    font(true, 10);
    drawLine(doc, initCap(text), MARGIN + PAD, y + 3, W);
    y += 20;
  };
  /** One bordered row; it continues on the next page when it is taller than the space left. */
  const row = (cells, shares, { boldFirst = false, head = false } = {}) => {
    const widths = shares.map((s) => s * W);
    const isBold = (i) => head || (boldFirst && i === 0);
    const lines = cells.map((c, i) => { font(isBold(i)); return wrap(doc, c, widths[i] - PAD * 2); });
    const total = Math.max(...lines.map((l) => l.length));
    for (let from = 0; from < total;) {
      room(Math.min(total - from, 3) * LINE + PAD * 2);
      const n = Math.min(total - from, Math.floor((bottom - y - PAD * 2) / LINE));
      const h = n * LINE + PAD * 2;
      let x = MARGIN;
      widths.forEach((w, i) => {
        if (isBold(i)) doc.rect(x, y, w, h).fill('#f6f6f6');
        doc.rect(x, y, w, h).lineWidth(0.5).strokeColor('#999999').stroke();
        font(isBold(i));
        lines[i].slice(from, from + n).forEach((l, k) => drawLine(doc, l, x + PAD, y + PAD + k * LINE, w - PAD * 2));
        x += w;
      });
      y += h;
      from += n;
    }
  };
  return {
    doc, W, paragraph, heading, row,
    space: (n) => { y += n; },
    finish: () => { doc.end(); return done; },
  };
};

const PNG_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * pdfkit decodes some PNGs in a callback, where a damaged file throws outside any
 * try/catch and would take the whole server down. Photos come from the public
 * form, so a PNG is checked completely before it is handed over.
 */
export const pngIsSound = (buf) => {
  try {
    let head = null;
    const data = [];
    for (let pos = 8; pos + 12 <= buf.length;) {
      const len = buf.readUInt32BE(pos);
      const type = buf.toString('latin1', pos + 4, pos + 8);
      if (type === 'IHDR') head = buf.subarray(pos + 8, pos + 8 + len);
      if (type === 'IDAT') data.push(buf.subarray(pos + 8, pos + 8 + len));
      pos += len + 12;
    }
    const [w, h] = [head.readUInt32BE(0), head.readUInt32BE(4)];
    if (head[12] !== 0 || !w || !h || w * h > 25e6) return false; // interlaced, empty or huge
    const rowBytes = Math.ceil((w * head[8] * PNG_CHANNELS[head[9]]) / 8) + 1;
    const raw = zlib.inflateSync(Buffer.concat(data), { maxOutputLength: rowBytes * h });
    if (raw.length !== rowBytes * h) return false;
    for (let y = 0; y < h; y++) if (raw[y * rowBytes] > 4) return false; // unknown row filter
    return true;
  } catch {
    return false;
  }
};

const TABLE_SHARES = {
  4: [0.28, 0.27, 0.27, 0.18],
  5: [0.2, 0.25, 0.27, 0.12, 0.16],
};

/** The pre-employment form, laid out like the web's Print form. `form` null = "No form on record"; `photo` is a Buffer. */
export const buildFormPdf = async ({ form, photo = null, submittedAt = null, name = '' }) => {
  const p = startDoc('Pre-Employment Application Form', [form, name]);
  if (!form) {
    p.paragraph('Pre - Employment Application Form', { bold: true, size: 14, align: 'center' });
    p.space(12);
    if (name) p.paragraph(name, { bold: true, size: 11, align: 'center' });
    p.paragraph('No form on record', { size: 11, align: 'center' });
    return p.finish();
  }

  let headWidth = p.W;
  if (photo) {
    try {
      if (photo[0] === 0x89 && !pngIsSound(photo)) throw new Error('damaged or unsupported PNG');
      p.doc.image(photo, MARGIN + p.W - 90, MARGIN, { fit: [90, 106], align: 'right' });
      headWidth = p.W - 100;
    } catch (e) {
      logger.warn(`[EXPORT] a form photo could not be placed in the PDF: ${e?.message ?? e}`);
    }
  }
  p.paragraph('Pre - Employment Application Form', { bold: true, size: 14, align: 'center', width: headWidth });
  p.paragraph([str(form.company), `Submitted online ${str(submittedAt)}`].filter(Boolean).join(' · '), { align: 'center', width: headWidth });
  p.space(headWidth < p.W ? 82 : 8);

  const { fields, tables } = formSections(form);
  for (const [label, value] of fields) if (value) p.row([label, value], [0.32, 0.68], { boldFirst: true });
  for (const t of tables) {
    if (!t.body.length) continue;
    p.heading(t.title);
    const shares = t.title === 'Declarations' ? [0.5, 0.12, 0.38] : TABLE_SHARES[t.head.length];
    p.row(t.head, shares, { head: true });
    for (const r of t.body) p.row(r, shares);
  }
  p.space(12);
  p.paragraph(`Declaration ${form.declaration_accepted ? 'accepted' : 'not accepted'}: I confirm that the information provided above and documents provided to secure employment are correct and genuine to the best of my knowledge and belief. I further understand that if any of these is found to false, forged or fake, it will render my employment liable for termination.`, { size: 8 });
  return p.finish();
};

const pct = (v) => (v === null || v === undefined ? '-' : `${v}%`);

/** Scores and summary of the latest evaluation (a rankJobApplicants row). No model, date or token data. */
export const buildEvaluationPdf = async (a, jobTitle) => {
  const p = startDoc('AI Evaluation', [a, jobTitle]);
  p.paragraph('AI Evaluation', { bold: true, size: 14, align: 'center' });
  p.space(10);
  const line = (label, value) => p.row([label, str(value)], [0.32, 0.68], { boldFirst: true });
  line('Candidate', a.candidate_name || 'Unnamed');
  line('Job title', jobTitle);
  if (a.evaluation_id == null) {
    p.space(12);
    p.paragraph('Not evaluated yet', { size: 11 });
    return p.finish();
  }
  line('Overall score', pct(a.overall_score));
  line('Compatibility', pct(a.compatibility));
  line('Technical match', pct(a.technical_match));
  line('Experience match', pct(a.experience_match));
  line('Recommendation', a.recommendation || '-');
  line('Summary', a.ai_note || '-');
  return p.finish();
};
