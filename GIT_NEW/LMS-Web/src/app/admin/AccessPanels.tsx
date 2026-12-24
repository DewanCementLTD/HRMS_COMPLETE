"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { rbacService } from "@/services/superAdminService";
import type {
  AdminUser, RbacCatalog, RbacEffective, RbacEmployee, RbacHistoryRow, ScopeOption,
} from "@/services/superAdminService";

const selectCls = "border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white";
const card = "bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden";

/** Exactly what a user can do, and where each right comes from. */
export function EffectivePanel({
  users, catalog, companies, onError,
}: { users: AdminUser[]; catalog: RbacCatalog; companies: ScopeOption[]; onError: (m: string) => void }) {
  const [usrid, setUsrid] = useState("");
  const [data, setData] = useState<RbacEffective | null>(null);
  const [loading, setLoading] = useState(false);

  const pick = (id: string) => {
    setUsrid(id);
    setData(null);
    if (!id) return;
    setLoading(true);
    rbacService.effective(id).then(setData)
      .catch((e) => onError(e instanceof Error ? e.message : "Could not load"))
      .finally(() => setLoading(false));
  };

  const screen = (s: string, m: string) => catalog.screens.find((x) => x.systm === s && x.modul === m)?.name ?? m;
  const company = (c: string) => companies.find((x) => x.code === c)?.name ?? (c === "*" ? "All" : `#${c}`);

  return (
    <div className="space-y-3">
      <select className={selectCls} value={usrid} onChange={(e) => pick(e.target.value)}>
        <option value="">Choose a user…</option>
        {users.map((u) => <option key={u.usrid} value={u.usrid}>{u.name || u.usrid} ({u.usrid})</option>)}
      </select>
      {loading && <Spinner />}
      {data && (
        <div className={card}>
          <div className="px-4 py-3 text-sm border-b border-gray-100">
            {!data.active && <span className="text-red-700">Account disabled or employee not active: no access at all. </span>}
            {data.full && <span className="text-indigo-700">Full admin: every right in every company.</span>}
          </div>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">Screen</th>
                <th className="text-left font-medium px-4 py-2">Action</th>
                <th className="text-left font-medium px-4 py-2">Company</th>
                <th className="text-left font-medium px-4 py-2">From</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data.entries.length === 0 && !data.full && (
                <tr><td colSpan={4} className="px-4 py-6 text-center text-gray-400">No rights.</td></tr>
              )}
              {data.entries.map((e, i) => (
                <tr key={i} className={e.blocked || !data.active ? "text-gray-400 line-through" : ""}>
                  <td className="px-4 py-2">{screen(e.systm, e.modul)}</td>
                  <td className="px-4 py-2 capitalize">{e.action}</td>
                  <td className="px-4 py-2">{company(e.compc)}</td>
                  <td className="px-4 py-2 no-underline">
                    {e.sources.join(", ")}{e.blocked && <span className="ml-1 text-red-600 no-underline">blocked for this user</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Who changed which access, when, with old and new values. Read-only. */
export function HistoryPanel({ onError }: { onError: (m: string) => void }) {
  const [target, setTarget] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState<RbacHistoryRow[] | null>(null);
  const [offset, setOffset] = useState(0);

  const load = (off = 0) => {
    setOffset(off);
    rbacService.history({ target, from, to, offset: off })
      .then((r) => setRows(r.items))
      .catch((e) => onError(e instanceof Error ? e.message : "Could not load"));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(0); }, []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-end">
        <input className={selectCls} placeholder="User / role / employee" value={target} onChange={(e) => setTarget(e.target.value)} />
        <input type="date" className={selectCls} value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" className={selectCls} value={to} onChange={(e) => setTo(e.target.value)} />
        <Button onClick={() => load(0)}>Filter</Button>
      </div>
      <div className={card}>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500">
            <tr>
              <th className="text-left font-medium px-4 py-2">When</th>
              <th className="text-left font-medium px-4 py-2">By</th>
              <th className="text-left font-medium px-4 py-2">What</th>
              <th className="text-left font-medium px-4 py-2">Old</th>
              <th className="text-left font-medium px-4 py-2">New</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 align-top">
            {rows === null && <tr><td colSpan={5} className="px-4 py-6 text-center"><Spinner /></td></tr>}
            {rows?.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-400">No changes found.</td></tr>}
            {rows?.map((r, i) => (
              <tr key={i}>
                <td className="px-4 py-2 whitespace-nowrap">{new Date(r.at).toLocaleString()}</td>
                <td className="px-4 py-2">{r.by}</td>
                <td className="px-4 py-2">{r.type.replace(/_/g, " ").toLowerCase()} <span className="text-gray-400">{r.target}</span></td>
                <td className="px-4 py-2 max-w-[260px] break-words text-xs text-gray-500">{r.old_value}</td>
                <td className="px-4 py-2 max-w-[260px] break-words text-xs text-gray-700">{r.new_value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => load(Math.max(0, offset - 100))}>Newer</Button>
        <Button size="sm" variant="secondary" disabled={(rows?.length ?? 0) < 100} onClick={() => load(offset + 100)}>Older</Button>
      </div>
    </div>
  );
}

/** HR_EMP_MASTER.MARKET_ENTRY: the "Add Market Data" button in the mobile app. Separate from web report rights. */
export function MarketEntryPanel({ onError, onNotice }: { onError: (m: string) => void; onNotice: (m: string) => void }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<RbacEmployee[]>([]);
  const [busy, setBusy] = useState("");

  const search = () => {
    if (q.trim().length < 2) return;
    rbacService.employees(q.trim()).then((r) => setRows(r.items))
      .catch((e) => onError(e instanceof Error ? e.message : "Could not search"));
  };

  async function toggle(e: RbacEmployee) {
    setBusy(e.empcode);
    try {
      await rbacService.setMarketEntry(e.empcode, !e.market_entry);
      setRows(rows.map((r) => (r.empcode === e.empcode ? { ...r, market_entry: !e.market_entry } : r)));
      onNotice(`Mobile market data entry ${e.market_entry ? "turned off" : "turned on"} for ${e.name}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not change it");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500">
        Employees with this switch on see &quot;Add Market Data&quot; in the mobile app. Default is off.
      </p>
      <div className="flex gap-2">
        <input className={`${selectCls} flex-1`} placeholder="Employee name, code or card (2+ characters)" value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
        <Button onClick={search}>Search</Button>
      </div>
      {rows.length > 0 && (
        <div className={`${card} divide-y divide-gray-100`}>
          {rows.map((e) => (
            <div key={e.empcode} className="px-4 py-2.5 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm text-gray-900">{e.name}</div>
                <div className="text-xs text-gray-400">{e.empcode}{e.card && ` · ${e.card}`}{e.usrid && ` · user ${e.usrid}`}</div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={e.market_entry} disabled={busy === e.empcode} onChange={() => toggle(e)} />
                Add Market Data
              </label>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
