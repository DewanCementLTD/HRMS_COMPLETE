import express from 'express';
import * as careers from '../controllers/careers.controller.js';
import { rateLimit } from '../middlewares/rateLimit.middleware.js';

// PUBLIC careers portal — no login. Only what a candidate needs: published,
// open jobs of an enabled company (by slug), CV upload, and submission.
const router = express.Router();

const browse = rateLimit({ windowMs: 60 * 1000, max: 120 });
const cv = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: 'Too many CV uploads. Please try again in a few minutes.' });
const submit = rateLimit({ windowMs: 15 * 60 * 1000, max: 5, message: 'Too many applications from this connection. Please try again later.' });

router.get('/', browse, careers.listPortals);
router.get('/:slug', browse, careers.getPortal);
router.get('/:slug/jobs/:job_id', browse, careers.getJob);
router.post('/:slug/cv', cv, careers.cvUpload, careers.uploadCv);
router.post('/:slug/apply', submit, careers.applyUpload, careers.apply);

export default router;
