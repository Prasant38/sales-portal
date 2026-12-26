# Sales Portal

Angular UI + Node/Express API that keeps all invoice data in yearly Excel workbooks
(`data\2026Data.xlsx`, `data\2027Data.xlsx`, â€¦) with one sheet per month.

## Features

- **Login** â€“ sign in with the default account **`admin` / `admin`** (created in `data\users.json` on first run,
  password stored as a scrypt hash). Change the password from the account menu (top-right). All API routes require a
  signed bearer token (12 h expiry); logging out revokes it on the server. Protected pages are guarded, so the
  browser's Back/Forward buttons or a typed URL cannot show the dashboard after logout â€” you are sent to the login page.
- **Invoice entry** â€“ Invoice Number, Date, Party Name, per-product / per-variant Quantity & Price
  (unit rate), Debit Amount (auto = Î£ qty Ã— price, with manual override), Deposited-Credit, Discount and
  a running per-party **Balance** (`previous balance + Debit âˆ’ Credit âˆ’ Discount`), carried forward across years.
- **Excel backend** â€“ `data\<year>Data.xlsx` is the source of truth. Each workbook has 12 month sheets with a
  3-level header (Product â†’ Variant â†’ Quantity/Price), a `Total` Quantity/Amount pair for multi-variant
  products, and a TOTAL row with SUM formulas. The workbook for the current year is created automatically
  (on startup and checked hourly), so a new year gets a new file without any action.
- **Products** â€“ add products with variants (e.g. POHA â†’ 1KG / 800Gm / Loose) or single items (e.g. Pasta),
  add/rename/delete variants, optional default prices. All existing workbooks are re-laid out automatically.
- **Dashboard** â€“ overall turnover, collections, outstanding, discounts, averages, MoM growth; month-wise sales
  vs collections, product share, product trend, variant-wise sales, invoices per month, top parties,
  outstanding balances and recent invoices. Year selector in the toolbar.
- Download the yearly workbook from the Invoices page.

## Project layout

```
Portal\
  core\     Shared API (TypeScript): Hono routes, Excel workbook store, auth, calculations
  server\   Node host  – stores workbooks on disk (data\<year>Data.xlsx)        http://localhost:3000
  worker\   Cloudflare Worker host – stores workbooks in D1 (or R2), serves the built client
  client\   Angular 22 + Angular Material + Chart.js                            http://localhost:4200 (dev proxy → 3000)
  data\     products.json, users.json, <year>Data.xlsx (Node host; created on first run)
```

The same `core` package runs in both hosts; only the storage adapter differs
(`server\src\fsStorage.ts` vs `worker\src\d1Storage.ts` / `r2Storage.ts`).

## Run (development)

```powershell
npm run install:all   # first time only
npm run dev           # builds core, then runs core watch + API (3000) + Angular dev server (4200)
```

Open http://localhost:4200 and sign in with `admin` / `admin`.

## Deploy option 1 – Cloudflare (Worker + D1, everything on Cloudflare, free tier, no card)

Prerequisites: a Cloudflare account and `npx wrangler login` done once on your machine. Workers and D1 free tiers need
no payment method (100k requests/day, 5 GB D1 storage, 100k D1 writes/day – far above what this app uses).

```powershell
cd worker
npx wrangler d1 create sales-portal-data     # once; paste the printed database_id into worker\wrangler.jsonc
cd ..
npm run cf:deploy                            # builds core + client, deploys worker with the client as static assets
```

Wrangler prints the URL (`https://sales-portal.<your-subdomain>.workers.dev`). Sign in with `admin` / `admin` and
change the password immediately – the site is public. The Excel workbooks are stored as `<year>Data.xlsx` blobs in the
D1 database (table `objects`) and can be downloaded from the Invoices page at any time.
Optional: `npx wrangler secret put AUTH_SECRET`; `CORS_ORIGIN` only for cross-origin front-ends.
Local preview with an emulated database: `npm run cf:dev`.
If you prefer R2 (requires a payment method on the account), swap `d1_databases` for the `r2_buckets` binding shown in
`worker\wrangler.jsonc` – the Worker picks whichever binding is present.

Notes for the Worker host:
- Logging out invalidates all sessions of that user (token versioning), since Workers have no shared memory.
- `worker\src\runtime-fixes.ts` works around a hang in the browser build of ExcelJS under the Workers runtime
  (browserify's `process.nextTick` shim loses its drain timer at request boundaries).
- D1 rows are limited to 1 MB; a yearly workbook with a few thousand invoices stays well under that.
## Deploy option 2 – your own Node host (VPS / PC)

```powershell
npm run build   # compiles core, server and client
npm start       # serves API + built UI on http://localhost:3000; workbooks in .\data
```

Environment variables: `PORT` (default 3000), `DATA_DIR` (default `.\data`), `AUTH_SECRET` (token signing key;
auto-generated into `data\.auth-secret` when not set), `CORS_ORIGIN` (comma-separated allowed front-end origins).

## Deploy option 3 – static client elsewhere, API on a Node host

Host the API with option 2 and build the client with `API_BASE_URL=https://your-api-host npm --prefix client run build`
(`client\scripts\build.mjs` bakes the URL into the bundle). Set `CORS_ORIGIN` on the API to the front-end origin.
For Cloudflare Pages use root directory `client`, build command `npm run build`, output `dist/client/browser` and the
`API_BASE_URL` environment variable.
## Notes

- To reset a forgotten password, stop the server, delete `data\users.json` and start again â€” `admin/admin` is recreated.
- Close the Excel file in Excel before saving from the app; the API returns a clear error if the file is locked.
- The Excel files are rewritten from the parsed data on every save, so keep the header structure intact if you
  edit them by hand. Rows are matched by Product name â†’ Variant name â†’ Quantity/Price headers.
- Products or variants that already have invoice data cannot be deleted (to protect the Excel columns).





