# Sales Portal

Angular UI + Node/Express API that keeps all invoice data in yearly Excel workbooks
(`data\2026Data.xlsx`, `data\2027Data.xlsx`, …) with one sheet per month.

## Features

- **Login** – sign in with the default account **`admin` / `admin`** (created in `data\users.json` on first run,
  password stored as a scrypt hash). Change the password from the account menu (top-right). All API routes require a
  signed bearer token (12 h expiry); logging out revokes it on the server. Protected pages are guarded, so the
  browser's Back/Forward buttons or a typed URL cannot show the dashboard after logout — you are sent to the login page.
- **Invoice entry** – Invoice Number, Date, Party Name, per-product / per-variant Quantity & Price
  (unit rate), Debit Amount (auto = Σ qty × price, with manual override), Deposited-Credit, Discount and
  a running per-party **Balance** (`previous balance + Debit − Credit − Discount`), carried forward across years.
- **Excel backend** – `data\<year>Data.xlsx` is the source of truth. Each workbook has 12 month sheets with a
  3-level header (Product → Variant → Quantity/Price), a `Total` Quantity/Amount pair for multi-variant
  products, and a TOTAL row with SUM formulas. The workbook for the current year is created automatically
  (on startup and checked hourly), so a new year gets a new file without any action.
- **Products** – add products with variants (e.g. POHA → 1KG / 800Gm / Loose) or single items (e.g. Pasta),
  add/rename/delete variants, optional default prices. All existing workbooks are re-laid out automatically.
- **Dashboard** – overall turnover, collections, outstanding, discounts, averages, MoM growth; month-wise sales
  vs collections, product share, product trend, variant-wise sales, invoices per month, top parties,
  outstanding balances and recent invoices. Year selector in the toolbar.
- Download the yearly workbook from the Invoices page.

## Project layout

```
Portal\
  server\   Express + ExcelJS API (TypeScript)     http://localhost:3000
  client\   Angular 22 + Angular Material + Chart.js  http://localhost:4200 (proxies /api → 3000)
  data\     products.json + <year>Data.xlsx (created on first run)
```

## Run (development)

```powershell
npm run install:all   # first time only
npm run dev           # starts API (3000) and Angular dev server (4200)
```

Open http://localhost:4200.

## Run (production)

```powershell
npm run build         # compiles server to server\dist and client to client\dist
npm start             # serves API + built UI on http://localhost:3000
```

Environment variables: `PORT` (default 3000), `DATA_DIR` (default `.\data`), `AUTH_SECRET` (token signing key;
auto-generated into `data\.auth-secret` when not set), `CORS_ORIGIN` (comma-separated list of allowed front-end
origins; all origins allowed when unset).

## Deploying

The API writes Excel files to disk, so it needs a **Node host with a persistent disk** (a VPS, Render/Railway/Fly.io
with a volume, or your own PC). Static hosts such as **Cloudflare Pages** can only serve the Angular client.

### Option A – everything on one Node host (simplest)

```powershell
npm run build   # installs sub-project deps, compiles server and client
npm start       # Express serves the API and the built UI on PORT
```

### Option B – client on Cloudflare Pages, API elsewhere

1. Deploy the `server\` folder to a Node host with persistent storage and note its public URL
   (e.g. `https://sales-api.example.com`). Set `CORS_ORIGIN` to your Pages URL.
   *Tip:* a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) can
   expose the API running on your own PC, keeping the Excel files local.
2. In Cloudflare Pages create the project from this repository with:

   | Setting | Value |
   |---|---|
   | Root directory | `client` |
   | Build command | `npm run build` |
   | Build output directory | `dist/client/browser` |
   | Environment variable | `API_BASE_URL` = `https://sales-api.example.com` |

   `client\public\_redirects` is included so deep links (e.g. `/invoices`) resolve to the SPA.
   `API_BASE_URL` is baked into the bundle at build time by `client\scripts\build.mjs`; leave it unset for
   same-origin deployments.

## Notes

- To reset a forgotten password, stop the server, delete `data\users.json` and start again — `admin/admin` is recreated.
- Close the Excel file in Excel before saving from the app; the API returns a clear error if the file is locked.
- The Excel files are rewritten from the parsed data on every save, so keep the header structure intact if you
  edit them by hand. Rows are matched by Product name → Variant name → Quantity/Price headers.
- Products or variants that already have invoice data cannot be deleted (to protect the Excel columns).
