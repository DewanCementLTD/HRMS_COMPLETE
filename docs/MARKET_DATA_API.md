# Market Data API (YDC HRMS)

Field employees record market visits (competitor prices per shop) in the YDC mobile app. HR users view the reports and manage the lists on the web portal.

- **Base path:** `/market` on the YDC API, the same host as `/auth/login`.
- **YDC only.** If the server has `MARKET_DATA_ENABLED` off, every `/market` route answers **404**. Sysnovix never turns it on.
- **Tables:** `Node-LMS-Backend/sql/2026-12-24_market_data.sql`.
- **Code:** `src/routes/marketData.routes.js`.

## Conventions

| Item | Rule |
|---|---|
| Sign-in | `Authorization: Bearer <session_token>`: the `session_token` from `POST /auth/login`. The employee always comes from the token. The API never reads an employee id from the request. |
| Dates | `visit_date` is `YYYY-MM-DD`. Timestamps are ISO-8601 UTC, e.g. `2026-12-24T05:44:17.000Z`. |
| Blank vs zero | `null` (or a missing field) means "not recorded". `0` means zero. Both are stored and returned exactly as sent. |
| Numbers | JSON numbers only; text such as `"10"` is refused. Quantity must be a whole number, 0 or more. Prices may have up to 2 decimals, 0 or more. Both have an upper limit of 10,000,000. |
| Text | Trimmed. Empty text counts as blank. Urdu is stored as written. |
| Ids | All list ids are stable numbers, and a deactivated item keeps its id. |

### Error bodies

**Mobile routes** (`/market/app/...`) always answer with this shape:

```json
{ "code": "EMPTY_VISIT",
  "message": "Nothing was entered. Fill at least one price, quantity, note or feedback.",
  "detail": { "code": "EMPTY_VISIT", "message": "..." } }
```

Read `message` and show it to the user. A 422 `INVALID` error also has an `issues` array that lists every field problem. When the first problem is inside a shop, the body also has `line_id` (that shop's `line_id`), so the app can open that shop. The new fields (`new_market_name`, `new_market_city`, `new_retailer_name`, `new_retailer_contact_no`, `new_retailer_address`) have no codes of their own: their problems come as `INVALID`.

| Status | Code | What the app should do |
|---|---|---|
| 401 | `SESSION_REQUIRED` | Token missing or expired. Keep waiting visits and send them after the next login. |
| 403 | `MARKET_NO_ACCESS` | Entry permission is off, or the employee is not active. Hide the feature but keep waiting visits. |
| 404 | (feature off) | Body `{"detail":"Not found"}`. The feature is not available. |
| 404 | `SHOP_NOT_FOUND` / `NOT_FOUND` | The visit or shop does not exist for this employee. |
| 413 / 415 | (photo) | Photo larger than 8 MB, or not a JPEG/PNG. |
| 422 | `INVALID`, `INVALID_DATE`, `FUTURE_DATE`, `EMPTY_VISIT`, `PRODUCT_REQUIRED`, `UNKNOWN_PRODUCT`, `UNKNOWN_ITEM` | The visit is rejected. Show `message` and let the user correct it. |
| 5xx / timeout | n/a | Retry later with the same `client_ref`. |

**Web routes** use the API's usual shape:
- 401: `{"detail":{"code":"SESSION_REQUIRED",...}}`
- 403: `{"detail":{"code":"NO_ACCESS","message":"You do not have access to this"}}`
- 409 and other 422 errors from the service: `{"detail":{"code","message"}}`
- 422 validation errors: `{"detail":[{type,loc,msg,input}]}`

---

## Mobile app

On **every** request the server checks four things:
- the token is valid;
- the employee is active (`HR_EMP_MASTER.STATUS` = `A`);
- `HR_EMP_MASTER.MARKET_ENTRY = 'Y'` (set from HRMS Admin → Mobile market entry);
- the employee's company is `HR_EMP_MASTER.UNIT_ID`.

If HR turns the permission off, the very next request gets **403**. The employee does not need to log in again.

### 1. Permission and form lists: `GET /market/app/form`

This one call tells the app whether the employee has the permission. The answers mean:
- **200**: allowed. The body holds everything the form needs for the employee's company. Store it for offline use.
- **403**: no permission.
- **404**: the feature is off.

Lists contain active items only, in display order.

```json
{
  "enabled": true,
  "server_date": "2026-12-24",
  "employee": { "empcode": "100312.1", "name": "HAMMAD ALI" },
  "company": { "compc": "1", "name": "Dewan Cement" },
  "products": [ { "product_id": 1, "name": "Cement", "unit": "Bags" } ],
  "brands": [
    { "brand_id": 1, "product_id": 1, "name": "Dewan", "sort_order": 1, "is_own": true, "is_others": false },
    { "brand_id": 2, "product_id": 1, "name": "Bestway", "sort_order": 2, "is_own": false, "is_others": false },
    { "brand_id": 12, "product_id": 1, "name": "Others", "sort_order": 12, "is_own": false, "is_others": true }
  ],
  "markets": [ { "market_id": 1, "name": "Mansehra City", "city": "Mansehra" } ],
  "retailers": [ { "retailer_id": 1, "market_id": 1, "name": "Khawja Cement", "contact_no": null, "address": null } ],
  "feedback_reasons": [ { "reason_id": 1, "name": "Competitor rate low" } ]
}
```

### 2. Submit a visit: `POST /market/app/visits`

The request body is JSON. Only `client_ref`, `visit_date` and each shop's `line_id` are required; every other field may be blank.

```json
{
  "client_ref": "3f2b9c1e-7a4d-4e1b-9b3a-2c5d8e9f0a11",
  "visit_date": "2026-12-24",
  "product_id": 1,
  "market_id": 1,
  "feedback_text": "Bestway rate kam hai",
  "reason_ids": [1, 4],
  "gps": { "latitude": 34.3302, "longitude": 73.1968, "accuracy": 15.0,
           "captured_at": "2026-12-24T10:12:00+05:00", "mocked": false },
  "app_version": "2.4.0",
  "shops": [
    {
      "line_id": "shop-1",
      "retailer_id": 1,
      "typed_location": "Mansehra City",
      "note": null,
      "gps": { "latitude": 34.3305, "longitude": 73.1970, "accuracy": 8.0,
               "captured_at": "2026-12-24T10:05:00+05:00", "mocked": false },
      "brands": [
        { "brand_id": 1,  "qty": null, "wholesale_price": 1390, "retail_price": 1450 },
        { "brand_id": 2,  "qty": 0,    "wholesale_price": 1400, "retail_price": 1450 },
        { "brand_id": 12, "qty": 20,   "wholesale_price": null, "retail_price": 1420, "other_brand_name": "Power" }
      ]
    }
  ]
}
```

**Fields**

| Field | Rule |
|---|---|
| `client_ref` | 8–64 characters from `A-Z a-z 0-9 . _ : -`. Made once per visit on the phone and reused on every retry. |
| `visit_date` | The day the form was filled, in the phone's date. Older dates are accepted, because an offline visit can arrive late. Future dates get 422 `FUTURE_DATE`. |
| `product_id` | Optional when the company has only one active product. Otherwise it is required (422 `PRODUCT_REQUIRED`). |
| `market_id`, `retailer_id`, `reason_ids`, `brand_id` | Must belong to the employee's company (422 `UNKNOWN_ITEM`). Brands must also belong to the visit's product. Deactivated items are still accepted, because a draft may be older than the change. |
| `new_market_name` | Up to 100 characters. A market that is not in the list yet: send its name **instead of** `market_id` (both together get 422). The server looks for a market with that name in the employee's company, ignoring case and extra spaces. If it finds one, the visit uses it; otherwise it adds the market. |
| `new_retailer_name` | Up to 100 characters, per shop. A trader that is not in the list yet: send its name **instead of** `retailer_id`. It is matched or added in the visit's market the same way, so the visit must have a `market_id` or a `new_market_name` (422 otherwise). If two shops of one visit send the same new name, both use the same trader. |
| `new_market_city` | Up to 100 characters, optional. Only together with `new_market_name` (422 otherwise). Saved as the new market's city. If the name matched an existing market, it only fills that market's city when the city is blank; it never overwrites one. |
| `new_retailer_contact_no` | Up to 30 characters, per shop, optional: digits, spaces, `+ ( ) -` only (422 otherwise). Only together with `new_retailer_name`. Saved on the new trader, or fills a blank contact on the matched one. |
| `new_retailer_address` | Up to 300 characters, per shop, optional. Only together with `new_retailer_name`. Saved like the contact number. |
| New items | Added in the same save as the visit, so a refused visit adds nothing. They are active straight away, appear in the next `GET /market/app/form`, and show on the web's Market Lists with the employee's code as "added by". A matching name that HR has deactivated is reused but stays deactivated. |
| Retailer | A shop with neither `retailer_id` nor `new_retailer_name` is still accepted (older drafts); it shows as an unnamed shop, described by `note` or `typed_location`. |
| `gps` | Optional at visit and shop level. `latitude` and `longitude` are required whenever `gps` is sent. `accuracy` is in metres. `mocked: true` is stored and shown on the reports. |
| `brands` | Send a brand row only if something was entered. Rows whose four values are all blank are dropped. The same `brand_id` twice in one shop is refused. |
| `other_brand_name` | Use it on the "Others" brand (`is_others: true`). |
| `shops` | Up to 100 per visit, each with up to 100 brand rows. `line_id` must be unique within the visit. |
| Shop total | The server works out the total quantity; the app does not send it. |

**Rules**

- **Empty visit:** 422 `EMPTY_VISIT` when nothing was entered. Picking a market or a shop does not count. Any of these does: a price, a quantity, an "Others" brand name, the typed location, a note, feedback text or a feedback reason.
- **All or nothing:** the visit is saved completely, or not at all.

**201 Created**

```json
{ "visit_id": 57, "client_ref": "3f2b9c1e-...", "visit_date": "2026-12-24",
  "received_at": "2026-12-24T05:44:17.000Z", "duplicate": false, "market_id": 1,
  "shops": [ { "line_id": "shop-1", "shop_id": 91, "retailer_id": 1 } ] }
```

`market_id` and each shop's `retailer_id` are the ids the visit was saved with, including ones just added from `new_market_name` / `new_retailer_name`. Either may be `null`.

**Same `client_ref` sent again:** the answer is **200** with the first result and `"duplicate": true`. Nothing new is saved, even if the body differs. The app should treat 200 and 201 alike as success.

**Place names:** the server works out the place name from the coordinates after the visit is saved, so visits filled offline get one too. It retries later if the lookup fails, and the visit is never refused because of it.

### 3. Shop photo: `POST /market/app/visits/{client_ref}/shops/{line_id}/photo`

Send the photo after the visit was accepted, as `multipart/form-data` with one field `file`: a JPEG or PNG of at most 8 MB.

| Answer | Meaning |
|---|---|
| 200 `{ "shop_id": 91, "has_photo": true, "duplicate": false }` | Photo saved. |
| 200 with `"duplicate": true` | That shop already had a photo. The first one is kept and the call counts as done. |
| 404 `SHOP_NOT_FOUND` | No accepted visit with that `client_ref` and `line_id` for this employee. |

Retrying a failed upload is safe, and it never changes the visit.

### 4. My visits: `GET /market/app/visits?page=1&limit=20`

Returns the employee's own visits, newest `visit_date` first. `limit` is at most 50.

```json
{ "page": 1, "limit": 20, "has_more": true,
  "visits": [ { "visit_id": 57, "client_ref": "3f2b...", "visit_date": "2026-12-24",
                "received_at": "2026-12-24T05:44:17.000Z",
                "market": { "market_id": 1, "name": "Mansehra City" },
                "place_name": "Mansehra", "place_status": "found",
                "shops_count": 3, "photos_count": 2 } ] }
```

`place_status` has four values:
- `pending`: the server will look the name up;
- `found`: the name was found;
- `not_found`: the server gave up;
- `no_gps`: no location was sent.

### 5. Visit detail: `GET /market/app/visits/{visit_id}`

Only the employee's own visits are returned; any other visit gets 404.

```json
{
  "visit_id": 57, "client_ref": "3f2b...", "visit_date": "2026-12-24", "received_at": "...",
  "employee": { "empcode": "100312.1", "name": "HAMMAD ALI" },
  "company": { "compc": "1", "name": "Dewan Cement" },
  "branch": { "code": 1, "name": "Head Office" },
  "product": { "product_id": 1, "name": "Cement", "unit": "Bags" },
  "market": { "market_id": 1, "name": "Mansehra City", "city": "Mansehra" },
  "feedback_text": "Bestway rate kam hai",
  "feedback_reasons": [ { "reason_id": 1, "name": "Competitor rate low" } ],
  "gps": { "latitude": 34.3302, "longitude": 73.1968, "accuracy": 15, "captured_at": "...", "mocked": false },
  "place_name": "Mansehra", "place_status": "found", "app_version": "2.4.0",
  "shops": [ {
    "shop_id": 91, "line_id": "shop-1",
    "retailer": { "retailer_id": 1, "name": "Khawja Cement" },
    "typed_location": "Mansehra City", "note": null,
    "gps": { "latitude": 34.3305, "longitude": 73.197, "accuracy": 8, "captured_at": "...", "mocked": false },
    "place_name": "Mansehra", "place_status": "found", "has_photo": true,
    "total_qty": 20,
    "brands": [ { "brand_id": 1, "name": "Dewan", "is_own": true, "is_others": false,
                  "qty": null, "wholesale_price": 1390, "retail_price": 1450, "other_brand_name": null } ]
  } ]
}
```

There are two separate location names:
- `typed_location` is what the employee wrote;
- `place_name` is the name the server found from GPS.

One never overwrites the other.

### 6. Current place name: `GET /market/app/place-name?lat=34.3302&lng=73.1968`

Returns `{ "place_name": "Mansehra" }` for the review screen, or `{ "place_name": null }` when the name cannot be found right now. Show "Location captured, name will appear after sync" in that case. The app does not need to call this after submitting.

---

## Web portal

Every route below requires all of the following:
- the web session token;
- `RBAC_ENABLED`;
- the MD right named in the table below.

Company rules:
- Results only ever include the companies where the user holds that right.
- Asking for a `compc` outside them gets **403**.
- Downloads add `?export=1`, which needs the screen's **export** right. The answer has the same rows as the screen, all of them with no paging. The web builds CSV and PDF from it with `TableExport` / `printTablePdf`, so a file always matches the screen.

| Route | Right (module MD) |
|---|---|
| `GET /market/masters/{kind}?compc=&include_inactive=1` | `MD_MASTERS` view |
| `POST /market/masters/{kind}` | `MD_MASTERS` add |
| `PUT /market/masters/{kind}/{id}` | `MD_MASTERS` edit |
| `PUT /market/masters/{kind}/{id}/status` body `{ "active": false }` | `MD_MASTERS` edit |
| `GET /market/filters` (dropdown lists for the report filters) | view on **any** MD screen |
| `GET /market/visits` | `MD_VISITS` view (export with `export=1`) |
| `GET /market/visits/{id}` | `MD_VISITS` view |
| `GET /market/visits/{id}/shops/{shop_id}/photo` (image bytes; the token may also come as `?session_token=` for `<img>`/links) | `MD_VISITS` or `MD_DAILY_RPT` view |
| `GET /market/reports/daily?date=YYYY-MM-DD` | `MD_DAILY_RPT` |
| `GET /market/reports/price-comparison` | `MD_PRICE_CMP` |
| `GET /market/reports/price-trend?period=day\|week\|month` | `MD_PRICE_TREND` |
| `GET /market/reports/feedback` | `MD_FEEDBACK` |
| `GET /market/reports/activity` | `MD_ACTIVITY` |

### Filter lists: `GET /market/filters`

Lists for the report filters, limited to the companies where the user holds view on at least one MD screen:
`{ companies: [{compc, name, has_market_data}], markets: [{id, compc, name, city_name, active}], retailers: [{id, compc, market_id, name, active}], brands: [{id, compc, product_id, name, is_own, is_others, active}], employees: [{empcode, name, compc}] }`.
- Inactive items are included (old visits use them), marked `active: false`.
- `has_market_data` is true when the company has a product set up; the report screens list only those companies.
- Employees are everyone who has sent a visit, plus everyone with Mobile market entry on.

### Master lists

`kind` is one of `products`, `brands`, `markets`, `retailers` or `reasons`.

| Kind | Fields (POST needs `compc` + the required ones) |
|---|---|
| products | `name`*, `unit_name`*, `sort_order` |
| brands | `name`*, `product_id`*, `sort_order`, `is_own`, `is_others` |
| markets | `name`*, `city_name`, `sort_order` |
| retailers | `name`*, `market_id`*, `contact_no`, `address`, `sort_order` |
| reasons | `name`*, `sort_order` |

- **List row:** `{ id, compc, active, ...fields, updated_by, updated_at }`.
- **POST** returns `{ id }`. **PUT** accepts any subset of the fields; the company cannot be changed.
- **Errors:**
  - a name already used in the same company (or under the same product or market) gets 409 `DUPLICATE`;
  - a parent product or market from another company gets 422 `BAD_PARENT`.
- **Deleting:** items are never deleted. Deactivate them instead: they leave the mobile form but stay correct in old visits.

### Filters (visits and every report)

| Filter | Meaning |
|---|---|
| `compc` | One company. If left out, all companies the user may see are included. |
| `date_from`, `date_to` | Inclusive range on `visit_date`. |
| `market_id`, `empcode` | Exact match. |
| `retailer_id`, `brand_id` | Keep a visit when any of its shops matches. In the price reports, keep only that retailer's or brand's figures; price comparison also keeps the own brand, so the gap can be shown. |
| `export=1` | Download: needs the export right and returns every row. |

The visit list also takes `page` and `page_size` (at most 200) and returns `{ total, visits: [...] }`. Each visit row has these fields:
- `visit_id`, `visit_date`, `received_at`;
- `late`: true when it was received after its visit date;
- `employee`, `company`, `branch_name`, `market_name`;
- `place_name`, `has_gps` (false = no GPS was sent), `gps_mocked`, `feedback_text`, `shops_count`.

### Daily Market Visit Report: `GET /market/reports/daily?date=2026-12-24&compc=1`

Every submission each employee made that day, merged into one list per employee, like the paper form:

```json
{ "date": "2026-12-24",
  "companies": [ {
    "compc": "1", "name": "Dewan Cement", "unit": "Bags",
    "brands": [ { "brand_id": 1, "name": "Dewan", "is_own": true, "is_others": false } ],
    "employees": [ {
      "empcode": "100312.1", "name": "HAMMAD ALI", "branch_name": "...", "submissions": 2,
      "feedback": [ { "visit_id": 57, "market_name": "Mansehra City", "text": "...", "reasons": ["Competitor rate low"] } ],
      "shops": [ { "visit_id": 57, "shop_id": 91, "received_at": "...", "market_name": "Mansehra City",
                   "retailer_name": "Khawja Cement", "typed_location": "Mansehra City", "place_name": "Mansehra",
                   "note": null, "has_photo": true, "gps_mocked": false, "total_qty": 20,
                   "figures": { "1": { "qty": null, "wholesale_price": 1390, "retail_price": 1450, "other_brand_name": null } } } ]
    } ]
  } ] }
```

- `brands` gives the column order. It lists active brands, plus any retired brand that appears in that day's figures.
- `figures` is keyed by `brand_id`. A brand that is missing from it was not recorded.
- Each shop also has `lat` / `lng` (the shop's own GPS, else the visit's; `null` = no GPS) for a map link, and `late` (received after the visit date).

### Other reports

Each answers `{ "filters": {...}, "rows": [...] }`.

| Report | One row per | Fields |
|---|---|---|
| price-comparison | company, market, day, brand | `avg_wholesale`, `avg_retail`, `wholesale_samples`, `retail_samples`, `own_avg_wholesale`, `own_avg_retail`, `gap_wholesale`, `gap_retail` (gap = brand − own brand, so a positive gap means the competitor is dearer) |
| price-trend | period start, company, brand | `avg_` / `min_` / `max_` wholesale and retail, sample counts |
| feedback | company, market, reason | `visits` with that reason (`reason_id: null` = visits with no reason picked), `market_total_visits`, `market_visits_with_text` |
| activity | employee, day | `submissions`, `shops`, `retailers`, `markets`, `late_submissions`, `first_received_at`, `last_received_at` |

Averages ignore blank values. A 0 counts as 0.

---

## Assumptions

- Quantity is a whole number, and prices allow 2 decimals.
- `visit_date` uses the phone's own date. The server only refuses future dates, comparing against the server's local date (Pakistan time).
- Only the **first** photo of a shop is kept.
- Visits cannot be changed or deleted. There is no route for it, and the database triggers refuse it (ORA-20911).
- Place names come from OpenStreetMap Nominatim, the same service the web's location screen already uses. The server makes at most about one call per second and remembers each answer. Visits whose lookup failed are retried every 10 minutes, up to 20 tries.
- Photos are stored on the server under `EMP_DOCS/MARKET_PHOTOS`, or under `MARKET_PHOTOS_ROOT` if that setting is given. They are served only through the routes above.

## Open questions

- Should one visit allow more than one "Others" brand row per shop? Today each brand appears once per shop, so one "Others" with one typed name.
- How long should shop photos be kept? There is no clean-up today.
