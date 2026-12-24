import { Router } from 'express';

import { validate } from '../middlewares/validate.middleware.js';
import { requireSuperAdmin } from '../middlewares/superAdmin.middleware.js';
import * as schemas from '../models/superAdmin.schema.js';
import * as controller from '../controllers/superAdmin.controller.js';
import { requireRbac } from '../middlewares/permission.middleware.js';
import * as rbac from '../controllers/rbacAdmin.controller.js';
import * as rbacSchemas from '../models/rbac.schema.js';

const router = Router();

// Sign-in is the only open route; everything else needs the Bearer token it
// returns, and the USRID inside that token must still be in SUPER_ADMIN_USRIDS.
router.post('/login', validate(schemas.adminLoginSchema), controller.login);

router.get('/me', requireSuperAdmin, controller.me);
router.get('/users', requireSuperAdmin, controller.listUsers);
router.get('/scope', requireSuperAdmin, controller.scopeOptions);

router.post('/users', requireSuperAdmin, validate(schemas.createUserSchema), controller.createUser);
router.put('/users/:usrid/companies', requireSuperAdmin, validate(schemas.setCompaniesSchema), controller.setCompanies);
router.put('/users/:usrid/branches', requireSuperAdmin, validate(schemas.setBranchesSchema), controller.setBranches);
router.put('/users/:usrid/status', requireSuperAdmin, validate(schemas.setStatusSchema), controller.setStatus);
router.put('/users/:usrid/password', requireSuperAdmin, validate(schemas.setPasswordSchema), controller.setPassword);

// ── Access management (YDC, RBAC_ENABLED; 404 elsewhere) ──
// Panel sign-in plus an HRMS Admin right of the signed-in account.
const ha = (modul, action) => [requireSuperAdmin, requireRbac, rbac.requireAdminRight(modul, action)];

router.get('/rbac/catalog', ha('HA_ROLES', 'view'), rbac.catalog);
router.get('/rbac/roles', ha('HA_ROLES', 'view'), rbac.roles);
router.post('/rbac/roles', ha('HA_ROLES', 'add'), validate(rbacSchemas.createRoleSchema), rbac.createRole);
router.put('/rbac/roles/:id', ha('HA_ROLES', 'edit'), validate(rbacSchemas.updateRoleSchema), rbac.updateRole);
router.put('/rbac/roles/:id/status', ha('HA_ROLES', 'edit'), validate(rbacSchemas.roleStatusSchema), rbac.roleStatus);

router.get('/rbac/users/:usrid', ha('HA_USER_ACCESS', 'view'), validate(rbacSchemas.userParamSchema), rbac.userAccess);
router.put('/rbac/users/:usrid/roles', ha('HA_USER_ACCESS', 'edit'), validate(rbacSchemas.userRolesSchema), rbac.userRoles);
router.put('/rbac/users/:usrid/perms', ha('HA_USER_ACCESS', 'edit'), validate(rbacSchemas.userPermsSchema), rbac.userPerms);
router.get('/rbac/users/:usrid/effective', ha('HA_EFFECTIVE', 'view'), validate(rbacSchemas.userParamSchema), rbac.effective);

router.get('/rbac/history', ha('HA_HISTORY', 'view'), validate(rbacSchemas.historySchema), rbac.history);

router.get('/rbac/employees', ha('HA_USER_ACCESS', 'view'), validate(rbacSchemas.employeeSearchSchema), rbac.employees);
router.put('/rbac/employees/:empcode/market-entry', ha('HA_USER_ACCESS', 'edit'), validate(rbacSchemas.marketEntrySchema), rbac.marketEntry);

export default router;
