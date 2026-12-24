"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { RBAC_ACTIONS, rbacService } from "@/services/superAdminService";
import type { RbacCatalog, RbacRole, RbacUserAccess, RbacUserPerm, ScopeOption } from "@/services/superAdminService";

/**
 * One user's roles (each for chosen companies) and user-specific rights:
 * an extra grant, or a block that always beats the roles.
 * Companies offered are the ones the user holds (set under "Access").
 */
export function UserAccessModal({
  usrid, catalog, roles, companies, onClose, onSaved,
}: {
  usrid: string;
  catalog: RbacCatalog;
  roles: RbacRole[];
  companies: ScopeOption[];
  onClose: () => void;
  onSaved: (notice: string) => void;
}) {
  const [data, setData] = useState<RbacUserAccess | null>(null);
  const [assign, setAssign] = useState<Record<number, string[]>>({});
  const [perms, setPerms] = useState<RbacUserPerm[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    rbacService.userAccess(usrid)
      .then((d) => {
        setData(d);
        setAssign(Object.fromEntries(d.roles.map((r) => [r.role_id, r.companies])));
        setPerms(d.perms);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load"));
  }, [usrid]);

  const companyName = (c: string) => (c === "*" ? "All my companies" : companies.find((x) => x.code === c)?.name ?? `#${c}`);
  const userCompanies = ["*", ...(data?.companies ?? [])];

  const toggleCompany = (roleId: number, c: string) => {
    const cur = assign[roleId] ?? [];
    const next = c === "*" ? (cur.includes("*") ? [] : ["*"])
      : cur.includes(c) ? cur.filter((x) => x !== c) : [...cur.filter((x) => x !== "*"), c];
    setAssign({ ...assign, [roleId]: next });
  };

  const firstScreen = catalog.screens[0];
  const updatePerm = (i: number, patch: Partial<RbacUserPerm>) =>
    setPerms(perms.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  async function save() {
    setSaving(true);
    setError("");
    try {
      const assignments = Object.entries(assign)
        .filter(([, comps]) => comps.length)
        .map(([role_id, comps]) => ({ role_id: Number(role_id), companies: comps }));
      await rbacService.setUserRoles(usrid, assignments);
      await rbacService.setUserPerms(usrid, perms.filter((p) => p.actions.length));
      onSaved(`Roles and rights saved for ${usrid}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={`Roles & rights — ${data?.name || usrid}`}
      subtitle="Takes effect on the user's next request"
      size="lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!data}>Save</Button>
        </>
      }
    >
      {error && <p className="mb-3 text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
      {!data ? <div className="py-10 flex justify-center"><Spinner /></div> : (
        <div className="space-y-6">
          {data.companies.length === 0 && (
            <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
              This user holds no company yet. Assign companies under &quot;Access&quot; first.
            </p>
          )}
          <section>
            <h3 className="text-sm font-medium text-gray-800 mb-2">Roles</h3>
            <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl">
              {roles.filter((r) => r.active || assign[r.role_id]?.length).map((r) => (
                <div key={r.role_id} className="px-3 py-2">
                  <div className="text-sm text-gray-800">{r.name}{r.is_full && <span className="ml-2 text-xs text-indigo-600">full admin</span>}</div>
                  <div className="mt-1 flex flex-wrap gap-3">
                    {userCompanies.map((c) => (
                      <label key={c} className="flex items-center gap-1.5 text-xs text-gray-600">
                        <input type="checkbox" checked={(assign[r.role_id] ?? []).includes(c)} onChange={() => toggleCompany(r.role_id, c)} />
                        {companyName(c)}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-medium text-gray-800">User-specific rights</h3>
              <Button size="sm" variant="secondary" disabled={!firstScreen}
                onClick={() => setPerms([...perms, { systm: firstScreen.systm, modul: firstScreen.modul, compc: "*", type: "G", actions: [] }])}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add
              </Button>
            </div>
            {perms.length === 0 && <p className="text-xs text-gray-400">None. The user has only what the roles give.</p>}
            <div className="space-y-2">
              {perms.map((p, i) => {
                const screen = catalog.screens.find((s) => s.systm === p.systm && s.modul === p.modul);
                return (
                  <div key={i} className={`border rounded-xl px-3 py-2 ${p.type === "B" ? "border-red-200 bg-red-50/40" : "border-gray-100"}`}>
                    <div className="flex flex-wrap gap-2 items-center">
                      <select className="border border-gray-300 rounded-lg px-2 py-1 text-sm" value={p.type}
                        onChange={(e) => updatePerm(i, { type: e.target.value as "G" | "B" })}>
                        <option value="G">Extra right</option>
                        <option value="B">Block</option>
                      </select>
                      <select className="border border-gray-300 rounded-lg px-2 py-1 text-sm max-w-[260px]" value={`${p.systm}.${p.modul}`}
                        onChange={(e) => { const [systm, modul] = e.target.value.split("."); updatePerm(i, { systm, modul, actions: [] }); }}>
                        {catalog.modules.map((m) => (
                          <optgroup key={m.systm} label={m.name}>
                            {catalog.screens.filter((s) => s.systm === m.systm).map((s) => (
                              <option key={s.modul} value={`${s.systm}.${s.modul}`}>{s.name}</option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      <select className="border border-gray-300 rounded-lg px-2 py-1 text-sm" value={p.compc}
                        onChange={(e) => updatePerm(i, { compc: e.target.value })}>
                        {userCompanies.map((c) => <option key={c} value={c}>{companyName(c)}</option>)}
                      </select>
                      <button aria-label="Remove" className="ml-auto text-gray-400 hover:text-red-600"
                        onClick={() => setPerms(perms.filter((_, j) => j !== i))}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-3">
                      {RBAC_ACTIONS.filter((a) => screen?.actions.includes(a)).map((a) => (
                        <label key={a} className="flex items-center gap-1.5 text-xs text-gray-600 capitalize">
                          <input type="checkbox" checked={p.actions.includes(a)}
                            onChange={(e) => updatePerm(i, { actions: e.target.checked ? [...p.actions, a] : p.actions.filter((x) => x !== a) })} />
                          {a}
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}
