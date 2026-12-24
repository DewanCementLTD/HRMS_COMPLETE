"use client";

import { useState } from "react";
import { Copy, Pencil, Plus } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { rbacService } from "@/services/superAdminService";
import type { RbacCatalog, RbacPerm, RbacRole } from "@/services/superAdminService";

import { PermGrid } from "./PermGrid";

type Draft = { role_id: number | null; name: string; descr: string; perms: RbacPerm[]; copy_from: number | null; is_full: boolean };

/** Roles: create, edit, copy, deactivate. Rights in a module-wise grid. */
export function RolesPanel({
  catalog, roles, onChanged, onError,
}: {
  catalog: RbacCatalog;
  roles: RbacRole[];
  onChanged: (notice: string) => void;
  onError: (msg: string) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const screenName = (systm: string, modul: string) =>
    catalog.screens.find((s) => s.systm === systm && s.modul === modul)?.name ?? modul;

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      if (draft.role_id == null) {
        await rbacService.createRole({ name: draft.name, descr: draft.descr, perms: draft.perms, copy_from: draft.copy_from });
      } else {
        await rbacService.updateRole(draft.role_id, { name: draft.name, descr: draft.descr, perms: draft.perms });
      }
      onChanged(`Role "${draft.name}" saved`);
      setDraft(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not save the role");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(r: RbacRole) {
    try {
      await rbacService.setRoleActive(r.role_id, !r.active);
      onChanged(`Role "${r.name}" ${r.active ? "deactivated" : "activated"}`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not change the role");
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setDraft({ role_id: null, name: "", descr: "", perms: [], copy_from: null, is_full: false })}>
          <Plus className="h-4 w-4 mr-1.5" /> New role
        </Button>
      </div>
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm divide-y divide-gray-100">
        {roles.map((r) => (
          <div key={r.role_id} className="px-4 py-3 flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-gray-900">
                {r.name}
                {r.is_full && <span className="ml-2 text-xs text-indigo-600">full admin</span>}
                {!r.active && <span className="ml-2 text-xs text-gray-400">deactivated</span>}
              </div>
              <div className="text-xs text-gray-500">{r.descr}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {r.is_full
                  ? <span className="text-xs text-gray-500">Every right in every company</span>
                  : r.perms.map((p) => (
                    <span key={p.modul} className="px-1.5 py-0.5 rounded-md bg-gray-100 text-[11px] text-gray-600">
                      {screenName(p.systm, p.modul)}: {p.actions.join(", ")}
                    </span>
                  ))}
              </div>
            </div>
            <div className="text-xs text-gray-400 whitespace-nowrap pt-1">{r.members} user{r.members === 1 ? "" : "s"}</div>
            <div className="flex gap-1.5 whitespace-nowrap">
              <Button size="sm" variant="secondary"
                onClick={() => setDraft({ role_id: r.role_id, name: r.name, descr: r.descr, perms: r.perms, copy_from: null, is_full: r.is_full })}>
                <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
              </Button>
              {!r.is_full && (
                <Button size="sm" variant="secondary"
                  onClick={() => setDraft({ role_id: null, name: `${r.name} (copy)`, descr: r.descr, perms: r.perms, copy_from: r.role_id, is_full: false })}>
                  <Copy className="h-3.5 w-3.5 mr-1" /> Copy
                </Button>
              )}
              <Button size="sm" variant={r.active ? "danger" : "secondary"} onClick={() => toggle(r)}>
                {r.active ? "Deactivate" : "Activate"}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {draft && (
        <Modal
          title={draft.role_id == null ? "New role" : `Edit role — ${draft.name}`}
          subtitle="You can only give rights you hold yourself"
          size="lg"
          onClose={() => setDraft(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button>
              <Button onClick={save} loading={saving} disabled={!draft.name.trim()}>Save role</Button>
            </>
          }
        >
          <div className="space-y-4">
            <Input label="Role name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
            <Input label="Description" value={draft.descr} onChange={(e) => setDraft({ ...draft, descr: e.target.value })} />
            {draft.is_full
              ? <p className="text-sm text-gray-500">The full admin role has every right; it has no grid.</p>
              : <PermGrid catalog={catalog} value={draft.perms} onChange={(perms) => setDraft({ ...draft, perms, copy_from: null })} />}
          </div>
        </Modal>
      )}
    </div>
  );
}
