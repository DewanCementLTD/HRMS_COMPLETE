import { verifyEmployeeToken, sessionOwnsCard } from '../services/employeeSession.service.js';
import { getAdminUsrid } from '../services/adminRights.service.js';
import { logger } from '../utils/logger.js';

/**
 * Employee self-service gate that also lets an HR admin act for anyone.
 *
 * It does what requireEmployee does (signed session token from /auth/login,
 * and the card in the request must be the token's own card), with two
 * differences:
 *
 *  1. A token whose card is an enabled SEC_USERNAME account (the same test
 *     requireHrAdmin applies) may name any card, so HR can read or manage
 *     another employee's records.
 *
 *  2. `strict: false` is for endpoints the installed app (Play Store v1.6.7)
 *     already calls. Most /auth/* routes never asked for a token, and there is
 *     no way to tell from here whether that build sends one on every call. So
 *     in lenient mode a request WITHOUT a usable token still goes through
 *     (logged, so the logs show when old clients have gone), while a valid
 *     token naming someone else's card is refused with 403 as usual. Setting
 *     EMPLOYEE_AUTH_STRICT=true turns every lenient route strict at once, once
 *     the old builds are gone. Brand-new routes are always strict.
 *
 * `cardFrom(req)` says where the route keeps the card; by default the path
 * param, then query, then body, all under `card_no`. It reads the raw request
 * so the gate can run BEFORE multer buffers an upload into memory.
 */
const strictEverywhere = () =>
  String(process.env.EMPLOYEE_AUTH_STRICT ?? '').trim().toLowerCase() === 'true';

const tokenFrom = (req) => {
  const header = String(req.headers.authorization ?? '');
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
};

const defaultCardFrom = (req) =>
  req.params?.card_no ?? req.query?.card_no ?? req.body?.card_no ?? null;

/** Whether a session belongs to an HR admin. Errors count as "not an admin". */
export const sessionIsHrAdmin = async (session) => {
  if (!session?.card_no) return false;
  try {
    return (await getAdminUsrid(session.card_no)) != null;
  } catch (err) {
    logger.warn({ err }, `[ACCESS] HR admin lookup failed for ${session.card_no}`);
    return false;
  }
};

export const employeeAccess = ({ strict = false, cardFrom = defaultCardFrom } = {}) =>
  async (req, res, next) => {
    try {
      const mustAuth = strict || strictEverywhere();
      const session = verifyEmployeeToken(tokenFrom(req));
      const requested = cardFrom(req);
      const requestedCard = requested == null ? '' : String(requested).trim();

      if (!session) {
        if (mustAuth) {
          return res.status(401).json({
            detail: { code: 'SESSION_REQUIRED', message: 'Sign in again to continue' },
          });
        }
        logger.info(`[ACCESS] legacy request without a session token: ${req.method} ${req.baseUrl}${req.route?.path ?? ''}`);
        res.locals.employee = null;
        return next();
      }

      res.locals.employee = session;
      res.locals.isHrAdmin = false;

      if (requestedCard && !sessionOwnsCard(session, requestedCard)) {
        if (await sessionIsHrAdmin(session)) {
          res.locals.isHrAdmin = true;
          return next();
        }
        logger.warn(`[ACCESS] card mismatch: token=${session.card_no} tried to act for ${requestedCard}`);
        return res.status(403).json({
          detail: { code: 'CARD_MISMATCH', message: 'You can only access your own records' },
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
