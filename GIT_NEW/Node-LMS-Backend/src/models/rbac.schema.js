import { z } from 'zod';

const action = z.enum(['view', 'add', 'edit', 'delete', 'export', 'approve']);
const code = z.string().trim().min(1).max(80);
const perm = z.object({ systm: code.max(2), modul: code, actions: z.array(action).default([]) });
const compc = z.string().trim().min(1).max(2); // '*' = all of the user's companies

const roleBody = z.object({
  name: z.string().trim().min(1, 'Role name is required').max(60),
  descr: z.string().max(200).optional().default(''),
  perms: z.array(perm).max(500).default([]),
  copy_from: z.coerce.number().int().optional().nullable(),
});

const usridParam = z.object({ usrid: z.string().trim().min(1).max(2) });
const roleParam = z.object({ id: z.coerce.number().int() });

export const createRoleSchema = z.object({ body: roleBody });
export const updateRoleSchema = z.object({ params: roleParam, body: roleBody.omit({ copy_from: true }) });
export const roleStatusSchema = z.object({ params: roleParam, body: z.object({ active: z.boolean() }) });

export const userParamSchema = z.object({ params: usridParam });
export const userRolesSchema = z.object({
  params: usridParam,
  body: z.object({
    assignments: z.array(z.object({ role_id: z.coerce.number().int(), companies: z.array(compc).min(1) })).max(100),
  }),
});
export const userPermsSchema = z.object({
  params: usridParam,
  body: z.object({
    items: z.array(perm.extend({ compc: compc.default('*'), type: z.enum(['G', 'B']).default('G') })).max(500),
  }),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const historySchema = z.object({
  query: z.object({
    target: z.string().max(100).optional(),
    from: day.optional(),
    to: day.optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  }),
});

export const employeeSearchSchema = z.object({ query: z.object({ q: z.string().trim().min(2).max(60) }) });
export const marketEntrySchema = z.object({
  params: z.object({ empcode: z.string().trim().min(1).max(30) }),
  body: z.object({ enabled: z.boolean() }),
});
