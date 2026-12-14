import multer from 'multer';

/**
 * Image uploads from the mobile app: JPEG or PNG only, decided by the file's
 * first bytes rather than its name or the Content-Type the client claims.
 *
 * The declared part type is still checked, but leniently: Flutter's
 * MultipartFile.fromPath sends application/octet-stream unless the app sets a
 * type, so that one is let through to the byte check instead of being refused.
 */

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (buf, sig) => buf.length >= sig.length && sig.every((b, i) => buf[i] === b);

/** 'jpg' | 'png' | null, from the buffer's magic bytes. */
export const sniffImageType = (buf) => {
  if (!Buffer.isBuffer(buf)) return null;
  if (startsWith(buf, JPEG)) return 'jpg';
  if (startsWith(buf, PNG)) return 'png';
  return null;
};

const DECLARED_OK = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'application/octet-stream', '']);

/** True when the part's declared Content-Type is one we may accept. */
export const declaredTypeAcceptable = (mimetype) =>
  DECLARED_OK.has(String(mimetype ?? '').trim().toLowerCase());

/**
 * Express middleware: one image under field `file`, at most `maxBytes`.
 * Too large → 413, any other multipart error → 400, both as JSON.
 * Then: missing file → 400, wrong declared or actual type → 415.
 * On success `req.file.imageExt` is 'jpg' or 'png'.
 */
export const singleImageUpload = (maxBytes) => {
  const mb = Math.round(maxBytes / (1024 * 1024));
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 40 },
  }).single('file');

  return (req, res, next) =>
    upload(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ success: false, detail: `Image is larger than ${mb} MB` });
        }
        return res.status(400).json({ success: false, detail: err.message || 'Upload failed' });
      }
      if (!req.file || !req.file.buffer?.length) {
        return res.status(400).json({ success: false, detail: 'file is required' });
      }
      const ext = sniffImageType(req.file.buffer);
      if (!declaredTypeAcceptable(req.file.mimetype) || !ext) {
        return res.status(415).json({ success: false, detail: 'Only JPEG or PNG images are accepted' });
      }
      req.file.imageExt = ext;
      return next();
    });
};
