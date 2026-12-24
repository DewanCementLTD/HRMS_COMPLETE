import { apiRequest, withSession } from "./api";

// YDC Market Data (web side). Endpoints and fields: docs/MARKET_DATA_API.md.
// Every call is checked again by the API (RBAC module MD + company scope).

export type Num = number | null;

export interface MdFilters {
  compc?: string;
  date?: string;
  date_from?: string;
  date_to?: string;
  market_id?: string;
  retailer_id?: string;
  brand_id?: string;
  empcode?: string;
  period?: "day" | "week" | "month";
}

export interface FilterLists {
  companies: { compc: string; name: string; has_market_data: boolean }[];
  markets: { id: number; compc: string; name: string; city_name: string | null; active: boolean }[];
  retailers: { id: number; compc: string; market_id: number; name: string; active: boolean }[];
  brands: { id: number; compc: string; product_id: number; name: string; is_own: boolean; is_others: boolean; active: boolean }[];
  employees: { empcode: string; name: string | null; compc: string }[];
}

export interface DailyFigure { qty: Num; wholesale_price: Num; retail_price: Num; other_brand_name: string | null }
export interface DailyShop {
  visit_id: number; shop_id: number; received_at: string; market_name: string | null;
  retailer_name: string | null; typed_location: string | null; place_name: string | null; note: string | null;
  has_photo: boolean; gps_mocked: boolean | null; late: boolean; lat: Num; lng: Num;
  total_qty: Num; figures: Record<string, DailyFigure>;
}
export interface DailyEmployee {
  empcode: string; name: string | null; branch_name: string | null; submissions: number;
  feedback: { visit_id: number; market_name: string | null; text: string | null; reasons: string[] }[];
  shops: DailyShop[];
}
export interface DailyCompany {
  compc: string; name: string; unit: string | null;
  brands: { brand_id: number; name: string; is_own: boolean; is_others: boolean }[];
  employees: DailyEmployee[];
}
export interface DailyReport { date: string; companies: DailyCompany[] }

export interface VisitRow {
  visit_id: number; visit_date: string; received_at: string; late: boolean;
  employee: { empcode: string; name: string | null }; company: { compc: string; name: string };
  branch_name: string | null; market_name: string | null; place_name: string | null;
  has_gps: boolean; gps_mocked: boolean | null; feedback_text: string | null; shops_count: number;
}

export interface Gps { latitude: number; longitude: number; accuracy: Num; captured_at: string | null; mocked: boolean | null }
export interface VisitDetail {
  visit_id: number; visit_date: string; received_at: string;
  employee: { empcode: string; name: string | null }; company: { compc: string; name: string };
  branch: { code: string; name: string } | null; product: { product_id: number; name: string; unit: string };
  market: { market_id: number; name: string; city: string | null } | null;
  feedback_text: string | null; feedback_reasons: { reason_id: number; name: string }[];
  gps: Gps | null; place_name: string | null; place_status: string; app_version: string | null;
  shops: {
    shop_id: number; retailer: { retailer_id: number; name: string } | null; typed_location: string | null; note: string | null;
    gps: Gps | null; place_name: string | null; place_status: string; has_photo: boolean; total_qty: Num;
    brands: { brand_id: number; name: string; is_own: boolean; is_others: boolean; qty: Num; wholesale_price: Num; retail_price: Num; other_brand_name: string | null }[];
  }[];
}

export interface PriceCmpRow {
  date: string; compc: string; market_id: number | null; market_name: string | null; brand_id: number; brand_name: string; is_own: boolean;
  avg_wholesale: Num; avg_retail: Num; wholesale_samples: number; retail_samples: number;
  own_avg_wholesale: Num; own_avg_retail: Num; gap_wholesale: Num; gap_retail: Num;
}
export interface TrendRow {
  period_start: string; compc: string; brand_id: number; brand_name: string; is_own: boolean;
  avg_wholesale: Num; min_wholesale: Num; max_wholesale: Num; avg_retail: Num; min_retail: Num; max_retail: Num;
  wholesale_samples: number; retail_samples: number;
}
export interface FeedbackRow {
  compc: string; market_id: number | null; market_name: string | null; reason_id: number | null; reason_name: string | null;
  visits: number; market_total_visits: number; market_visits_with_text: number;
}
export interface ActivityRow {
  date: string; compc: string; empcode: string; name: string | null; submissions: number; shops: number;
  retailers: number; markets: number; late_submissions: number; first_received_at: string; last_received_at: string;
}

export type MasterKind = "products" | "brands" | "markets" | "retailers" | "reasons";
export interface MasterRow {
  id: number; compc: string; active: boolean; name: string; sort_order: number;
  unit_name?: string; product_id?: number; is_own?: boolean; is_others?: boolean;
  city_name?: string | null; market_id?: number; contact_no?: string | null; address?: string | null;
  updated_by: string | null; updated_at: string | null;
}

const qs = (f: object, extra: Record<string, string | number | undefined> = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const ex = (exportAll?: boolean) => (exportAll ? { export: 1 } : {});

export const mdApi = {
  filters: () => apiRequest<FilterLists>("/market/filters"),
  daily: (f: MdFilters, exportAll?: boolean) => apiRequest<DailyReport>(`/market/reports/daily${qs(f, ex(exportAll))}`),
  visits: (f: MdFilters, page: number, pageSize: number, exportAll?: boolean) =>
    apiRequest<{ total: number; visits: VisitRow[] }>(`/market/visits${qs(f, { page, page_size: pageSize, ...ex(exportAll) })}`),
  visit: (id: number) => apiRequest<VisitDetail>(`/market/visits/${id}`),
  priceComparison: (f: MdFilters, exportAll?: boolean) =>
    apiRequest<{ rows: PriceCmpRow[] }>(`/market/reports/price-comparison${qs(f, ex(exportAll))}`),
  priceTrend: (f: MdFilters, exportAll?: boolean) => apiRequest<{ rows: TrendRow[] }>(`/market/reports/price-trend${qs(f, ex(exportAll))}`),
  feedback: (f: MdFilters, exportAll?: boolean) => apiRequest<{ rows: FeedbackRow[] }>(`/market/reports/feedback${qs(f, ex(exportAll))}`),
  activity: (f: MdFilters, exportAll?: boolean) => apiRequest<{ rows: ActivityRow[] }>(`/market/reports/activity${qs(f, ex(exportAll))}`),
  masters: (kind: MasterKind, compc: string) => apiRequest<MasterRow[]>(`/market/masters/${kind}${qs({ compc, include_inactive: 1 })}`),
  createMaster: (kind: MasterKind, body: Record<string, unknown>) =>
    apiRequest<{ id: number }>(`/market/masters/${kind}`, { method: "POST", body }),
  updateMaster: (kind: MasterKind, id: number, body: Record<string, unknown>) =>
    apiRequest<unknown>(`/market/masters/${kind}/${id}`, { method: "PUT", body }),
  setMasterActive: (kind: MasterKind, id: number, active: boolean) =>
    apiRequest<unknown>(`/market/masters/${kind}/${id}/status`, { method: "PUT", body: { active } }),
  /** <img>/<a> URL: the browser cannot send the Authorization header, so the token rides in the query. */
  photoUrl: (visitId: number, shopId: number) => withSession(`/api/market/visits/${visitId}/shops/${shopId}/photo`),
};

export const mapUrl = (lat: Num, lng: Num) =>
  lat == null || lng == null ? null : `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
