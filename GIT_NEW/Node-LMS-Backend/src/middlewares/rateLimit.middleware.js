/**
 * Fixed-window per-IP rate limit for the public careers endpoints.
 * shortcut: in-memory, per process; use a shared store if the API is ever scaled out.
 */
const PRIVATE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|::ffff:127\.|fc|fd|fe80)/i;

/**
 * The browser's address. The API normally sits behind the Next.js proxy
 * (and maybe a web server), so the socket is loopback; then the right-most
 * public X-Forwarded-For entry is the client (entries to its left are
 * client-supplied and spoofable).
 */
export const clientIp = (req) => {
  const sock = String(req.socket?.remoteAddress || '');
  if (!PRIVATE.test(sock)) return sock;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i--) if (!PRIVATE.test(chain[i])) return chain[i];
  return chain[0] || sock;
};

export const rateLimit = ({ windowMs, max, message }) => {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const key = clientIp(req);
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset <= now) {
      h = { count: 0, reset: now + windowMs };
      hits.set(key, h);
    }
    if (++h.count > max) {
      res.set('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ detail: message || 'Too many requests. Please try again later.' });
    }
    next();
  };
};
