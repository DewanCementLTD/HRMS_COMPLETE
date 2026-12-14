import { sessionOwnsCard } from '../services/employeeSession.service.js';
import { sessionIsHrAdmin } from '../middlewares/employeeAccess.middleware.js';
import {
  parseUploadFields,
  saveUpload,
  listUploads,
  getUploadFile,
  empcodeForCardNo,
} from '../services/photoUpload.service.js';
import { logger } from '../utils/logger.js';

// Identity on /upload/*: the employee is whoever the session token says. The
// app only knows its CARD number (login card_no / profile card_no1), so the
// form's `empcode` field and the history path carry a card number, which is
// only compared with the token's card. The EMPCODE stored in LMS_PHOTO_UPLOADS
// is looked up here, server-side, from that card.

const cardMismatch = (res) =>
  res.status(403).json({
    success: false,
    detail: { code: 'CARD_MISMATCH', message: 'That card number does not belong to the signed-in employee' },
  });

const employeeNotFound = (res) =>
  res.status(404).json({ success: false, detail: 'Employee not found for this card number' });

// POST /upload/ — one photo plus where and how it was taken.
export const uploadPhoto = async (req, res, next) => {
  try {
    const session = res.locals.employee;
    const formCard = String(req.body?.empcode ?? '').trim();
    if (formCard && !sessionOwnsCard(session, formCard)) {
      logger.warn(`[UPLOAD] card mismatch: token=${session.card_no} form=${formCard}`);
      return cardMismatch(res);
    }

    const parsed = parseUploadFields(req.body);
    if (parsed.error) return res.status(400).json({ success: false, detail: parsed.error });

    const empcode = await empcodeForCardNo(session.card_no);
    if (!empcode) return employeeNotFound(res);

    const { tid, filename } = await saveUpload(empcode, req.file.imageExt, req.file.buffer, parsed.fields);
    res.json({ success: true, tid, filename });
  } catch (err) {
    next(err);
  }
};

// GET /upload/history/:card_no?limit=50 — newest first. The route's
// employeeAccess gate has already refused (403) a card that is not the token's,
// unless the caller is an HR admin.
export const uploadHistory = async (req, res, next) => {
  try {
    const raw = req.query?.limit;
    const limit = raw === undefined || raw === '' ? 50 : Number(raw);
    if (!Number.isInteger(limit) || limit < 1) {
      return res.status(400).json({ detail: 'limit must be a whole number from 1 to 100' });
    }

    // Own records: resolve from the token's card (its canonical, suffixed
    // form — the path may name the same person as "100002" or "100002.1").
    // HR admin looking at someone else: resolve the card in the path.
    const session = res.locals.employee;
    const card = sessionOwnsCard(session, req.params.card_no) ? session.card_no : req.params.card_no;
    const empcode = await empcodeForCardNo(card);
    if (!empcode) return employeeNotFound(res);

    const items = await listUploads(empcode, Math.min(limit, 100));
    res.json({ items });
  } catch (err) {
    next(err);
  }
};

// GET /upload/file/:tid — the image bytes, for the owner or an HR admin.
// The storage path never leaves the server.
export const uploadFile = async (req, res, next) => {
  try {
    const tid = Number(req.params.tid);
    if (!Number.isInteger(tid) || tid < 1) {
      return res.status(400).json({ detail: 'tid must be a positive whole number' });
    }
    const found = await getUploadFile(tid);
    if (!found) return res.status(404).json({ detail: 'Upload not found' });

    const session = res.locals.employee;
    const ownEmpcode = await empcodeForCardNo(session.card_no);
    const isOwner = ownEmpcode !== null && String(found.empcode) === ownEmpcode;
    if (!isOwner && !(await sessionIsHrAdmin(session))) {
      return res.status(403).json({
        detail: { code: 'CARD_MISMATCH', message: 'You can only access your own records' },
      });
    }
    if (!found.abs) return res.status(404).json({ detail: 'Image file is no longer available' });

    res.set('Cache-Control', 'private, max-age=3600');
    res.type(found.ext === 'png' ? 'image/png' : 'image/jpeg');
    res.sendFile(found.abs);
  } catch (err) {
    next(err);
  }
};
