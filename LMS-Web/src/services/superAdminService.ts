/**
 * Super admin panel (/admin).
 *
 * A separate sign-in from the main app: the panel holds a short-lived bearer
 * token of its own, so being signed in as an employee grants nothing here and
 * closing the panel does not disturb the ordinary session.
 */

const API_BASE_URL = "/api";
const TOKEN_KEY = "sa_token";

export interface AdminUser {
  usrid: string;
  name: string;
  ulevl: string;
  enabled: boolean;
  mobile: string;
  ecode: string;
  companies: string[];
  branches: string[];
  is_super_admin: boolean;
}

export interface ScopeOption {
  code: string;
  name: string;
}

export interface BranchOption extends ScopeOption {
  compc: string;
}

export interface NewUserPayload {
  usrid: string;
  name?: string;
  password: string;
  ulevl?: "M" | "U";
  mobile?: string;
  ecode?: string;
  companies: string[];
  branches: string[];
}

export const getToken = () =>
  typeof window === "undefined" ? null : window.sessionStorage.getItem(TOKEN_KEY);

// sessionStorage, not localStorage: the token dies with the tab, which suits a
// panel that can rewrite everyone's access rights.
export const setToken = (token: string) => window.sessionStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => window.sessionStorage.removeItem(TOKEN_KEY);

async function adminRequest<T>(
  endpoint: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {}
): Promise<T> {
  const { method = "GET", body, auth = true } = options;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}/admin${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    // An expired or revoked token must not leave a half-usable screen behind.
    if (res.status === 401 && auth) clearToken();
    const err = await res.json().catch(() => ({}));
    const d = err?.detail;
    const msg =
      typeof d === "string"
        ? d
        : Array.isArray(d)
          ? d.map((x) => x?.msg ?? String(x)).join(", ")
          : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return res.json();
}

// ── Access management (RBAC, YDC only: 404 elsewhere) ──
export type RbacAction = "view" | "add" | "edit" | "delete" | "export" | "approve";
export const RBAC_ACTIONS: RbacAction[] = ["view", "add", "edit", "delete", "export", "approve"];
export interface RbacScreen { systm: string; modul: string; name: string; actions: RbacAction[] }
export interface RbacCatalog { modules: { systm: string; name: string }[]; screens: RbacScreen[] }
export interface RbacPerm { systm: string; modul: string; actions: RbacAction[] }
export interface RbacRole {
  role_id: number; name: string; descr: string; is_full: boolean; active: boolean; members: number; perms: RbacPerm[];
}
export interface RbacUserPerm extends RbacPerm { compc: string; type: "G" | "B" }
export interface RbacUserAccess {
  usrid: string; name: string; enabled: boolean; ecode: string; companies: string[];
  roles: { role_id: number; companies: string[] }[];
  perms: RbacUserPerm[];
}
export interface RbacEffective {
  usrid: string; name: string; active: boolean; full: boolean;
  entries: { systm: string; modul: string; action: RbacAction; compc: string; sources: string[]; blocked: boolean }[];
}
export interface RbacHistoryRow {
  target: string; by: string; ip: string; at: string; type: string; old_value: string | null; new_value: string | null;
}
export interface RbacEmployee {
  empcode: string; name: string; compc: string; card: string; market_entry: boolean; usrid: string | null;
}

const u = (usrid: string) => encodeURIComponent(usrid);

export const rbacService = {
  catalog: () => adminRequest<RbacCatalog>("/rbac/catalog"),
  roles: () => adminRequest<{ items: RbacRole[] }>("/rbac/roles"),
  createRole: (body: { name: string; descr?: string; perms: RbacPerm[]; copy_from?: number | null }) =>
    adminRequest<{ role_id: number }>("/rbac/roles", { method: "POST", body }),
  updateRole: (id: number, body: { name: string; descr?: string; perms: RbacPerm[] }) =>
    adminRequest(`/rbac/roles/${id}`, { method: "PUT", body }),
  setRoleActive: (id: number, active: boolean) =>
    adminRequest(`/rbac/roles/${id}/status`, { method: "PUT", body: { active } }),
  userAccess: (usrid: string) => adminRequest<RbacUserAccess>(`/rbac/users/${u(usrid)}`),
  setUserRoles: (usrid: string, assignments: { role_id: number; companies: string[] }[]) =>
    adminRequest(`/rbac/users/${u(usrid)}/roles`, { method: "PUT", body: { assignments } }),
  setUserPerms: (usrid: string, items: RbacUserPerm[]) =>
    adminRequest(`/rbac/users/${u(usrid)}/perms`, { method: "PUT", body: { items } }),
  effective: (usrid: string) => adminRequest<RbacEffective>(`/rbac/users/${u(usrid)}/effective`),
  history: (params: { target?: string; from?: string; to?: string; offset?: number }) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
    return adminRequest<{ items: RbacHistoryRow[] }>(`/rbac/history?${q}`);
  },
  employees: (q: string) => adminRequest<{ items: RbacEmployee[] }>(`/rbac/employees?q=${encodeURIComponent(q)}`),
  setMarketEntry: (empcode: string, enabled: boolean) =>
    adminRequest(`/rbac/employees/${encodeURIComponent(empcode)}/market-entry`, { method: "PUT", body: { enabled } }),
};

export const superAdminService = {
  async login(usrid: string, password: string) {
    const res = await adminRequest<{
      token: string;
      user: { usrid: string; name: string; ulevl: string };
    }>("/login", { method: "POST", body: { usrid, password }, auth: false });
    setToken(res.token);
    return res.user;
  },

  /** Confirms a token kept from a page reload is still valid. */
  me: () => adminRequest<{ usrid: string }>("/me"),

  listUsers: () => adminRequest<{ items: AdminUser[] }>("/users"),

  scope: () =>
    adminRequest<{ companies: ScopeOption[]; branches: BranchOption[] }>("/scope"),

  setCompanies: (usrid: string, companies: string[]) =>
    adminRequest(`/users/${encodeURIComponent(usrid)}/companies`, {
      method: "PUT",
      body: { companies },
    }),

  setBranches: (usrid: string, branches: string[]) =>
    adminRequest(`/users/${encodeURIComponent(usrid)}/branches`, {
      method: "PUT",
      body: { branches },
    }),

  setStatus: (usrid: string, enabled: boolean) =>
    adminRequest(`/users/${encodeURIComponent(usrid)}/status`, {
      method: "PUT",
      body: { enabled },
    }),

  setPassword: (usrid: string, password: string) =>
    adminRequest(`/users/${encodeURIComponent(usrid)}/password`, {
      method: "PUT",
      body: { password },
    }),

  createUser: (payload: NewUserPayload) =>
    adminRequest<{ usrid: string }>("/users", { method: "POST", body: payload }),
};
