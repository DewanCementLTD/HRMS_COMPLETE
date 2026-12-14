import { Router } from 'express';
import { validate } from '../middlewares/validate.middleware.js';
import { requireHrAdmin } from '../middlewares/hrAdmin.middleware.js';
import { uploadSingleFile } from '../middlewares/upload.middleware.js';
import { employeeAccess } from '../middlewares/employeeAccess.middleware.js';
import { singleImageUpload } from '../utils/imageUpload.js';
// Schemas
import {
  listDocumentsSchema,
  uploadDocumentSchema,
  employeePhotoSchema,
  myPhotoSchema,
  orgChartPhotoSchema,
  companyLogoGetSchema,
  companyLogoUploadSchema,
  downloadDocumentSchema,
  deleteDocumentSchema,
} from '../models/documents.schema.js';
// Controllers
import {
  listEmployeeDocuments,
  uploadDocument,
  downloadDocument,
  removeDocument,
  uploadEmployeePhoto,
  getEmployeePhoto,
  uploadMyPhoto,
  deleteMyPhoto,
  getMyPhoto,
  getOrgChartPhoto,
  uploadCompanyLogo,
  getCompanyLogo,
} from '../controllers/documents.controller.js';

const router = Router();
// Mounted at /documents. Mirrors FastAPI routers/document_router.py.
// validate() runs first so requireHrAdmin can read res.locals.validated.query.admin_card_no.
// uploadSingleFile (multer) runs before validate() on multipart routes so form
// fields are available in req.body.
// NOTE: literal paths (company-logo / employee-photo / my-photo) are declared
// BEFORE the /:doc_id routes so they are not swallowed by the param match.

// ---------------------------------------------------------------------------
// Employee documents (HR_DOCUMENT rows + files under EMP_DOCS)
// ---------------------------------------------------------------------------
router.get('/', validate(listDocumentsSchema), requireHrAdmin, listEmployeeDocuments); // [x] http://localhost:8000/documents?empcode=100660.1&admin_card_no=100001.1
router.post('/', uploadSingleFile, validate(uploadDocumentSchema), requireHrAdmin, uploadDocument); // [*] http://localhost:8000/documents?admin_card_no=100001.1  Body (form-data): empcode:100660.1   d_type:CNIC   doc_name:Cnic Back  remarks:Uploaded from Postman, file=<binary>

// ---------------------------------------------------------------------------
// Employee photo (HR-managed; path saved to HR_EMP_MASTER.PATH)
// ---------------------------------------------------------------------------
router.get('/employee-photo', validate(employeePhotoSchema), requireHrAdmin, getEmployeePhoto); // [*] http://localhost:8000/documents/employee-photo?admin_card_no=100001.1&empcode=100660.1
router.post('/employee-photo', uploadSingleFile, validate(employeePhotoSchema), requireHrAdmin, uploadEmployeePhoto);  // [*] http://localhost:8000/documents/employee-photo?admin_card_no=100001.1&empcode=100660.1  Body (form-data): file=<image>

// ---------------------------------------------------------------------------
// My photo (employee self-service — no HR admin required)
// ---------------------------------------------------------------------------
router.get('/my-photo', validate(myPhotoSchema), getMyPhoto); // [*] http://localhost:8000/documents/my-photo?card_no=100660.1
// Writes require the login token of that card (or an HR admin's); the gate runs
// before the upload so an unauthorised 5 MB body is never buffered. JPEG/PNG
// only, checked by magic bytes; >5 MB → 413, other types → 415.
router.post('/my-photo', employeeAccess({ strict: true }), singleImageUpload(5 * 1024 * 1024), validate(myPhotoSchema), uploadMyPhoto); // [x] POST /documents/my-photo?card_no=100660.1  Bearer <session_token>  Body (form-data): file=<jpeg|png>
router.delete('/my-photo', employeeAccess({ strict: true }), validate(myPhotoSchema), deleteMyPhoto); // [x] DELETE /documents/my-photo?card_no=100660.1  Bearer <session_token>

// ---------------------------------------------------------------------------
// Org chart photo (same-branch peer — no HR admin required, but scoped)
// ---------------------------------------------------------------------------
router.get('/org-chart-photo', validate(orgChartPhotoSchema), getOrgChartPhoto); // [x] http://localhost:8000/documents/org-chart-photo?empcode=100011.2&card_no=100660.1

// ---------------------------------------------------------------------------
// Company logo (GET is public branding; POST is HR-admin gated)
// ---------------------------------------------------------------------------
router.get('/company-logo', validate(companyLogoGetSchema), getCompanyLogo); // [-] http://localhost:8000/documents/company-logo?compc=1
router.post('/company-logo', uploadSingleFile, validate(companyLogoUploadSchema), requireHrAdmin, uploadCompanyLogo); // [-] http://localhost:8000/documents/company-logo?admin_card_no=100001.1&compc=1  Body (form-data): file=<image>

// ---------------------------------------------------------------------------
// Single document by id (download / delete) — keep AFTER the literal paths
// ---------------------------------------------------------------------------
router.get('/:doc_id/download', validate(downloadDocumentSchema), requireHrAdmin, downloadDocument); // [-] http://localhost:8000/documents/5/download?admin_card_no=100001.1&inline=false
router.delete('/:doc_id', validate(deleteDocumentSchema), requireHrAdmin, removeDocument); // [-] http://localhost:8000/documents/5?admin_card_no=100001.1

export default router;
