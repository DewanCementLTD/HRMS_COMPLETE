"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { useAccess } from "@/components/layout/access-context";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { MdGate, useFilterLists, fmtTime, th, td } from "@/components/market/MdUi";
import { mdApi, type MasterKind, type MasterRow } from "@/services/marketDataService";

const TABS: { kind: MasterKind; label: string }[] = [
  { kind: "products", label: "Products" },
  { kind: "brands", label: "Brands" },
  { kind: "markets", label: "Markets" },
  { kind: "retailers", label: "Retailers" },
  { kind: "reasons", label: "Feedback reasons" },
];

// Items are ordered inside their parent (brands per product, retailers per market).
const parentOf = (kind: MasterKind, r: MasterRow) => (kind === "brands" ? r.product_id : kind === "retailers" ? r.market_id : 0) ?? 0;

/** Loose name match for the "similar retailer" warning: case, spaces, punctuation and trade words ignored. */
const looseName = (s: string) =>
  s.toLowerCase().replace(/\b(cement|traders?|store|shop|and|co|company)\b/g, "").replace(/[^a-z0-9\u0600-\u06ff]/g, "");
/** Edit distance (typos such as Khawja / Khawaja). */
const distance = (a: string, b: string) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};
const similar = (a: string, b: string) => {
  const x = looseName(a), y = looseName(b);
  if (!x || !y) return false;
  const short = Math.min(x.length, y.length);
  return x === y || (short >= 4 && (x.includes(y) || y.includes(x))) || (short >= 5 && distance(x, y) <= (short >= 8 ? 2 : 1));
};

export default function MastersPage() {
  return <MdGate screen="MD_MASTERS"><MastersScreen /></MdGate>;
}

function MastersScreen() {
  const access = useAccess();
  const canAdd = access.can("MD", "MD_MASTERS", "add");
  const canEdit = access.can("MD", "MD_MASTERS", "edit");
  const { lists } = useFilterLists(true);
  const [compc, setCompc] = useState("");
  const [kind, setKind] = useState<MasterKind>("brands");
  const [rows, setRows] = useState<MasterRow[] | null>(null);
  const [products, setProducts] = useState<MasterRow[]>([]);
  const [markets, setMarkets] = useState<MasterRow[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<MasterRow | "new" | null>(null);

  useEffect(() => { if (!compc && lists?.companies.length) setCompc(lists.companies[0].compc); }, [lists, compc]);

  const load = useCallback(() => {
    if (!compc) return;
    setError("");
    setRows(null);
    Promise.all([mdApi.masters(kind, compc), mdApi.masters("products", compc), mdApi.masters("markets", compc)])
      .then(([r, p, m]) => { setRows(r); setProducts(p); setMarkets(m); })
      .catch((e) => { setError(e.message); setRows([]); });
  }, [kind, compc]);
  useEffect(load, [load]);

  const nameOf = (xs: MasterRow[], id?: number) => xs.find((x) => x.id === id)?.name ?? "-";
  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) =>
    (kind === "brands" ? nameOf(products, a.product_id).localeCompare(nameOf(products, b.product_id))
      : kind === "retailers" ? nameOf(markets, a.market_id).localeCompare(nameOf(markets, b.market_id)) : 0)
    || a.sort_order - b.sort_order || a.name.localeCompare(b.name),
  ), [rows, products, markets, kind]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await fn(); load(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  /** Move one place up/down inside its parent group, renumbering the group 10, 20, 30… */
  const move = (row: MasterRow, dir: -1 | 1) => act(async () => {
    const group = sorted.filter((r) => parentOf(kind, r) === parentOf(kind, row));
    const i = group.findIndex((r) => r.id === row.id);
    const j = i + dir;
    if (j < 0 || j >= group.length) return;
    [group[i], group[j]] = [group[j], group[i]];
    for (const [k, r] of group.entries()) {
      if (r.sort_order !== (k + 1) * 10) await mdApi.updateMaster(kind, r.id, { sort_order: (k + 1) * 10 });
    }
  });

  const extraCols: { header: string; cell: (r: MasterRow) => string }[] = {
    products: [{ header: "Unit", cell: (r: MasterRow) => r.unit_name ?? "-" }],
    brands: [
      { header: "Product", cell: (r: MasterRow) => nameOf(products, r.product_id) },
      { header: "Type", cell: (r: MasterRow) => (r.is_own ? "Our brand" : r.is_others ? "Others (typed name)" : "Competitor") },
    ],
    markets: [{ header: "City", cell: (r: MasterRow) => r.city_name ?? "-" }],
    retailers: [
      { header: "Market", cell: (r: MasterRow) => nameOf(markets, r.market_id) },
      { header: "Contact", cell: (r: MasterRow) => r.contact_no ?? "-" },
      { header: "Address", cell: (r: MasterRow) => r.address ?? "-" },
    ],
    reasons: [],
  }[kind];

  return (
    <div>
      <PageHeader title="Market Data Lists" subtitle="Products, brands, markets, retailers and reasons used by the mobile app. Items are never deleted: deactivate instead."
        actions={canAdd && compc ? <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4 mr-1" /> Add</Button> : undefined} />
      <div className="flex flex-wrap items-end gap-3 mb-4">
        {(lists?.companies.length ?? 0) > 1 && (
          <SearchableSelect className="w-56" label="Company" value={compc} allowClear={false}
            options={(lists?.companies ?? []).map((c) => ({ value: c.compc, label: c.name }))} onChange={setCompc} />
        )}
        <div className="flex flex-wrap gap-1 bg-slate-100 rounded-xl p-1">
          {TABS.map((t) => (
            <button key={t.kind} onClick={() => setKind(t.kind)}
              className={`px-3 py-1.5 rounded-lg text-sm ${kind === t.kind ? "bg-white shadow-sm font-semibold text-ink" : "text-slate-600"}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {error && <div className="mb-4"><Alert type="error" message={error} onClose={() => setError("")} /></div>}
      <Card className="overflow-x-auto">
        {rows === null ? <div className="py-16 flex justify-center"><Spinner /></div> : (
          <table className="min-w-full">
            <thead><tr>
              {["Name", ...extraCols.map((c) => c.header), "Order", "Status", "Last change", ""].map((h) => <th key={h} className={th}>{h}</th>)}
            </tr></thead>
            <tbody>
              {sorted.length ? sorted.map((r) => (
                <tr key={r.id} className={r.active ? "" : "opacity-60"}>
                  <td className={`${td} font-medium`}>{r.name}</td>
                  {extraCols.map((c) => <td key={c.header} className={td}>{c.cell(r)}</td>)}
                  <td className={`${td} whitespace-nowrap`}>
                    {canEdit && (
                      <>
                        <button disabled={busy} onClick={() => move(r, -1)} className="p-1 hover:bg-slate-100 rounded" title="Move up"><ArrowUp className="h-4 w-4" /></button>
                        <button disabled={busy} onClick={() => move(r, 1)} className="p-1 hover:bg-slate-100 rounded" title="Move down"><ArrowDown className="h-4 w-4" /></button>
                      </>
                    )}
                  </td>
                  <td className={td}>{r.active ? <span className="text-emerald-700">Active</span> : <span className="text-slate-500">Inactive</span>}</td>
                  <td className={`${td} text-xs text-slate-500`}>{fmtTime(r.updated_at)}{r.updated_by ? ` · ${r.updated_by}` : ""}</td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    {canEdit && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>Edit</Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => mdApi.setMasterActive(kind, r.id, !r.active))}>
                          {r.active ? "Deactivate" : "Activate"}
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              )) : <tr><td colSpan={extraCols.length + 5} className="py-10 text-center text-slate-500">Nothing in this list yet.</td></tr>}
            </tbody>
          </table>
        )}
      </Card>
      {editing && (
        <MasterForm kind={kind} compc={compc} row={editing === "new" ? null : editing} all={rows ?? []}
          products={products} markets={markets} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
    </div>
  );
}

function MasterForm({
  kind, compc, row, all, products, markets, onClose, onSaved,
}: {
  kind: MasterKind; compc: string; row: MasterRow | null; all: MasterRow[];
  products: MasterRow[]; markets: MasterRow[]; onClose: () => void; onSaved: () => void;
}) {
  const [v, setV] = useState<Record<string, string | boolean>>(() => ({
    name: row?.name ?? "", unit_name: row?.unit_name ?? "", city_name: row?.city_name ?? "",
    product_id: String(row?.product_id ?? (products.length === 1 ? products[0].id : "")),
    market_id: String(row?.market_id ?? ""), contact_no: row?.contact_no ?? "", address: row?.address ?? "",
    type: row?.is_own ? "own" : row?.is_others ? "others" : "competitor",
  }));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const s = (k: string) => String(v[k] ?? "").trim();

  const lookalikes = kind === "retailers" && s("name") && s("market_id")
    ? all.filter((r) => r.id !== row?.id && String(r.market_id) === s("market_id") && similar(r.name, s("name")))
    : [];

  const save = async () => {
    const nullable = (k: string) => s(k) || null;
    const body: Record<string, unknown> = { name: s("name") };
    if (kind === "products") body.unit_name = s("unit_name");
    if (kind === "brands") Object.assign(body, { product_id: Number(s("product_id")) || undefined, is_own: v.type === "own", is_others: v.type === "others" });
    if (kind === "markets") body.city_name = nullable("city_name");
    if (kind === "retailers") Object.assign(body, { market_id: Number(s("market_id")) || undefined, contact_no: nullable("contact_no"), address: nullable("address") });
    if (!row) body.sort_order = (Math.max(0, ...all.map((r) => r.sort_order)) + 10);
    setSaving(true);
    setError("");
    try {
      if (row) await mdApi.updateMaster(kind, row.id, body);
      else await mdApi.createMaster(kind, { compc, ...body });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`${row ? "Edit" : "Add"} ${TABS.find((t) => t.kind === kind)!.label.replace(/s$/, "").toLowerCase()}`} onClose={onClose} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        {error && <Alert type="error" message={error} />}
        <Input label="Name *" value={String(v.name)} onChange={set("name")} maxLength={100} autoFocus />
        {kind === "products" && <Input label="Unit * (e.g. Bags)" value={String(v.unit_name)} onChange={set("unit_name")} maxLength={30} />}
        {kind === "brands" && (
          <>
            <Select label="Product *" value={String(v.product_id)} onChange={set("product_id")} options={products.map((p) => ({ value: p.id, label: p.name }))} />
            <Select label="Type" value={String(v.type)} onChange={set("type")} options={[
              { value: "competitor", label: "Competitor" }, { value: "own", label: "Our brand" }, { value: "others", label: "Others (app user types the name)" },
            ]} />
          </>
        )}
        {kind === "markets" && <Input label="City" value={String(v.city_name)} onChange={set("city_name")} maxLength={100} />}
        {kind === "retailers" && (
          <>
            <Select label="Market *" value={String(v.market_id)} onChange={set("market_id")}
              options={markets.map((m) => ({ value: m.id, label: `${m.name}${m.active ? "" : " (inactive)"}` }))} />
            <Input label="Contact no" value={String(v.contact_no)} onChange={set("contact_no")} maxLength={30} />
            <Input label="Address" value={String(v.address)} onChange={set("address")} maxLength={300} />
          </>
        )}
        {lookalikes.length > 0 && (
          <div className="text-sm rounded-xl border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2">
            A similar retailer already exists in this market: <b>{lookalikes.map((r) => r.name).join(", ")}</b>. Check it is not the same shop before saving.
          </div>
        )}
      </div>
    </Modal>
  );
}
