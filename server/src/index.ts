import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { DATA_DIR, PORT, yearFile } from './config';
import { AuthService, extractToken } from './auth';
import { yearFileExists } from './excelStore';
import { InvoiceService } from './invoiceService';
import { HttpError, ProductStore } from './productStore';

const app = express();
// Restrict browsers to the deployed front-end origin(s) when CORS_ORIGIN is set (comma separated); otherwise allow all
const corsOrigins = (process.env.CORS_ORIGIN ?? '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors(corsOrigins.length ? { origin: corsOrigins } : {}));
app.use(express.json({ limit: '1mb' }));
// Never let browsers cache API responses (back/forward cache must not expose data after logout)
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  next();
});

const products = new ProductStore();
const invoices = new InvoiceService(products);
const auth = new AuthService();

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

function parseYear(v: unknown): number {
  const year = Number(v);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'Invalid year');
  return year;
}

// ---- Auth -----------------------------------------------------------------
app.post('/api/auth/login', (req, res, next) => {
  try {
    const { username, password } = req.body ?? {};
    res.json(auth.login(username, password));
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/logout', (req, res) => {
  auth.logout(extractToken(req));
  res.status(204).end();
});

app.use('/api', auth.requireAuth);

app.get('/api/auth/me', (req, res) => res.json(req.user));

app.post('/api/auth/change-password', wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  await auth.changePassword(req.user!.username, currentPassword, newPassword);
  res.status(204).end();
}));

// ---- Products -------------------------------------------------------------
app.get('/api/products', wrap(async (_req, res) => res.json(await products.list())));

app.post('/api/products', wrap(async (req, res) => {
  const { name, variants = [] } = req.body ?? {};
  const product = await products.addProduct(name, Array.isArray(variants) ? variants : []);
  await invoices.rewriteAll();
  res.status(201).json(product);
}));

app.put('/api/products/:id', wrap(async (req, res) => {
  const product = await products.updateProduct(req.params.id, { name: req.body?.name });
  await invoices.rewriteAll();
  res.json(product);
}));

app.delete('/api/products/:id', wrap(async (req, res) => {
  if (await invoices.productHasData(req.params.id)) {
    throw new HttpError(409, 'This product has invoice data recorded. Products with data cannot be deleted.');
  }
  await products.removeProduct(req.params.id);
  await invoices.rewriteAll();
  res.status(204).end();
}));

app.post('/api/products/:id/variants', wrap(async (req, res) => {
  const { name, defaultPrice } = req.body ?? {};
  if (await invoices.productHasData(req.params.id, '_')) {
    throw new HttpError(409, 'This product already has data as a single item; it cannot be split into variants.');
  }
  const product = await products.addVariant(req.params.id, name, defaultPrice);
  await invoices.rewriteAll();
  res.status(201).json(product);
}));

app.put('/api/products/:id/variants/:variantId', wrap(async (req, res) => {
  const { name, defaultPrice } = req.body ?? {};
  const product = await products.updateVariant(req.params.id, req.params.variantId, { name, defaultPrice });
  if (name !== undefined) await invoices.rewriteAll();
  res.json(product);
}));

app.delete('/api/products/:id/variants/:variantId', wrap(async (req, res) => {
  if (await invoices.productHasData(req.params.id, req.params.variantId)) {
    throw new HttpError(409, 'This variant has invoice data recorded and cannot be deleted.');
  }
  const product = await products.removeVariant(req.params.id, req.params.variantId);
  await invoices.rewriteAll();
  res.json(product);
}));

// ---- Years / invoices ------------------------------------------------------
app.get('/api/years', wrap(async (_req, res) => res.json(await invoices.years())));

app.get('/api/invoices', wrap(async (req, res) => {
  const year = parseYear(req.query.year ?? new Date().getFullYear());
  const month = req.query.month ? Number(req.query.month) : undefined;
  if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) throw new HttpError(400, 'Invalid month');
  res.json(await invoices.list(year, month));
}));

app.get('/api/invoices/:year/:invoiceNumber', wrap(async (req, res) => {
  res.json(await invoices.get(parseYear(req.params.year), req.params.invoiceNumber));
}));

app.post('/api/invoices', wrap(async (req, res) => {
  res.status(201).json(await invoices.create(req.body));
}));

app.put('/api/invoices/:year/:invoiceNumber', wrap(async (req, res) => {
  res.json(await invoices.update(parseYear(req.params.year), req.params.invoiceNumber, req.body));
}));

app.delete('/api/invoices/:year/:invoiceNumber', wrap(async (req, res) => {
  await invoices.remove(parseYear(req.params.year), req.params.invoiceNumber);
  res.status(204).end();
}));

app.get('/api/parties', wrap(async (req, res) => {
  res.json(await invoices.parties(parseYear(req.query.year ?? new Date().getFullYear())));
}));

app.get('/api/dashboard', wrap(async (req, res) => {
  res.json(await invoices.dashboard(parseYear(req.query.year ?? new Date().getFullYear())));
}));

app.get('/api/export/:year', wrap(async (req, res) => {
  const year = parseYear(req.params.year);
  await invoices.ensureYear(year);
  if (!(await yearFileExists(year))) throw new HttpError(404, 'No data for this year');
  res.download(yearFile(year), `${year}Data.xlsx`);
}));

// ---- Static client (production build) -------------------------------------
const clientDist = path.resolve(__dirname, '..', '..', 'client', 'dist', 'client', 'browser');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist, { index: false }));
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return res.status(err.status).json({ message: err.message });
  console.error(err);
  res.status(500).json({ message: (err as Error).message || 'Internal server error' });
});

async function start() {
  await auth.init();
  await products.load();
  const year = new Date().getFullYear();
  if (await invoices.ensureYear(year)) console.log(`Created ${year}Data.xlsx`);
  // Check once an hour so a new year's workbook appears automatically even if the server keeps running
  setInterval(() => invoices.ensureYear(new Date().getFullYear()).catch(err => console.error(err)), 60 * 60 * 1000);
  app.listen(PORT, () => console.log(`API listening on http://localhost:${PORT} (data: ${DATA_DIR})`));
}

start().catch(err => {
  console.error(err);
  process.exit(1);
});
