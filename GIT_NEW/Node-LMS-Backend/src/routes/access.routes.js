import { Router } from 'express';

import { RBAC_ENABLED } from '../config/tenant.js';
import { getDirectConnection } from '../config/database.js';
import { verifyEmployeeToken } from '../services/employeeSession.service.js';
import { loadAccess, loadCatalog, usridForCard } from '../services/access.service.js';
import { sessionTokenFrom } from '../middlewares/hrAdmin.middleware.js';
import { superAdminIds } from '../services/superAdmin.service.js';

const router = Router();

// GET /access/me — the signed-in user's rights, for menus and buttons only
// (every API checks again). Called on each page load, so a change shows
// without a new login. Without RBAC (sysnovix) the web app keeps its old rules.
router.get('/me', async (req, res, next) => {
  const session = verifyEmployeeToken(sessionTokenFrom(req));
  if (!RBAC_ENABLED) {
    // Recruitment "Download all" is for SUPER_ADMIN_USRIDS only here; the rest keeps the old rules.
    let usrid = null;
    if (session && superAdminIds().length) {
      const c = await getDirectConnection().catch(() => null);
      usrid = await usridForCard(c, session.card_no).catch(() => null);
      await c?.close();
    }
    return res.json({ rbac_enabled: false, ...(superAdminIds().includes(usrid) && { rights: { 'HW.HW_HR_ADMIN': ['export'] } }) });
  }
  if (!session) {
    return res.status(401).json({ detail: { code: 'SESSION_REQUIRED', message: 'Sign in again to continue' } });
  }
  let connection;
  try {
    connection = await getDirectConnection();
    const usrid = await usridForCard(connection, session.card_no);
    const access = usrid ? await loadAccess(connection, usrid) : null;
    const catalog = access?.full ? await loadCatalog(connection) : { screens: [] };
    res.json({
      rbac_enabled: true,
      usrid: access?.usrid || null,
      active: !!access?.active,
      full: !!access?.full,
      rights: access ? access.rightsMap(catalog.screens) : {},
    });
  } catch (err) {
    next(err);
  } finally {
    await connection?.close();
  }
});

export default router;
