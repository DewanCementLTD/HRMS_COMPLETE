import { Router } from 'express';
import { employeeAccess } from '../middlewares/employeeAccess.middleware.js';
import { singleImageUpload } from '../utils/imageUpload.js';
import { uploadPhoto, uploadHistory, uploadFile } from '../controllers/photoUpload.controller.js';

// Mounted at /upload. Photo attendance ("Upload" tab in the mobile app).
// Every route needs the login token (Bearer <session_token>); new routes, so
// strict from day one. Rows: LMS_PHOTO_UPLOADS (sql/2026-12-13_lms_photo_uploads.sql).
const router = Router();

// No card in the path: the employee is the token's own card. The form's
// `empcode` field, if sent, is a card number compared with the token's.
const signedIn = employeeAccess({ strict: true, cardFrom: () => null });

router.post('/', signedIn, singleImageUpload(8 * 1024 * 1024), uploadPhoto); // [x] POST /upload/  Bearer <session_token>  Body (form-data): file=<jpeg|png>, attendance_type=IN, latitude=24.86, longitude=67.0, ...
// The path value is the CARD number the app knows (login card_no / profile
// card_no1); 403 unless it is the token's own card (or the caller is HR admin).
router.get('/history/:card_no', employeeAccess({ strict: true }), uploadHistory); // [x] GET /upload/history/100002.1?limit=50  Bearer <session_token>
router.get('/file/:tid', signedIn, uploadFile); // [x] GET /upload/file/123  Bearer <session_token>  (image bytes; owner or HR admin)

export default router;
