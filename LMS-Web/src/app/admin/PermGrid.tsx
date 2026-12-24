"use client";

import { RBAC_ACTIONS } from "@/services/superAdminService";
import type { RbacAction, RbacCatalog, RbacPerm } from "@/services/superAdminService";

/**
 * Module-wise grid of screens x actions. Only the actions a screen supports get
 * a checkbox. "Select all" ticks every action of every screen in that module.
 */
export function PermGrid({
  catalog, value, onChange, disabled = false,
}: {
  catalog: RbacCatalog;
  value: RbacPerm[];
  onChange: (next: RbacPerm[]) => void;
  disabled?: boolean;
}) {
  const has = (systm: string, modul: string, a: RbacAction) =>
    !!value.find((p) => p.systm === systm && p.modul === modul)?.actions.includes(a);

  const set = (systm: string, modul: string, a: RbacAction, on: boolean) => {
    const rest = value.filter((p) => !(p.systm === systm && p.modul === modul));
    const cur = value.find((p) => p.systm === systm && p.modul === modul)?.actions ?? [];
    const actions = on ? [...new Set([...cur, a])] : cur.filter((x) => x !== a);
    onChange(actions.length ? [...rest, { systm, modul, actions }] : rest);
  };

  const setModule = (systm: string, on: boolean) => {
    const rest = value.filter((p) => p.systm !== systm);
    onChange(on
      ? [...rest, ...catalog.screens.filter((s) => s.systm === systm).map((s) => ({ systm, modul: s.modul, actions: [...s.actions] }))]
      : rest);
  };

  return (
    <div className="space-y-4">
      {catalog.modules.map((m) => {
        const screens = catalog.screens.filter((s) => s.systm === m.systm);
        const all = screens.every((s) => s.actions.every((a) => has(s.systm, s.modul, a)));
        return (
          <div key={m.systm} className="border border-gray-100 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between bg-gray-50 px-3 py-2">
              <span className="text-sm font-medium text-gray-800">{m.name}</span>
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                <input type="checkbox" checked={all} disabled={disabled} onChange={(e) => setModule(m.systm, e.target.checked)} />
                Select all
              </label>
            </div>
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-400">
                <tr>
                  <th className="text-left font-normal px-3 py-1.5">Screen</th>
                  {RBAC_ACTIONS.map((a) => <th key={a} className="font-normal px-2 py-1.5 capitalize">{a}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {screens.map((s) => (
                  <tr key={s.modul}>
                    <td className="px-3 py-1.5 text-gray-700">{s.name}</td>
                    {RBAC_ACTIONS.map((a) => (
                      <td key={a} className="px-2 py-1.5 text-center">
                        {s.actions.includes(a) ? (
                          <input
                            type="checkbox"
                            aria-label={`${s.name} ${a}`}
                            checked={has(s.systm, s.modul, a)}
                            disabled={disabled}
                            onChange={(e) => set(s.systm, s.modul, a, e.target.checked)}
                          />
                        ) : <span className="text-gray-200">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
