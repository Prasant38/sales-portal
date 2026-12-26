import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { AuthService, AuthUser } from './auth';
import { HttpError } from './errors';
import { ExcelStore, yearKey } from './excelStore';
import { InvoiceService } from './invoiceService';
import { buildPartiesWorkbook, partyExportRows } from './partyExport';
import { PartyStore } from './partyStore';
import { ProductStore } from './productStore';
import { Storage } from './storage';

export interface AppOptions {
  storage: Storage;
  /** Allowed browser origins for cross-origin deployments; all origins when empty. */
  corsOrigins?: string[];
  /** HMAC secret for tokens; generated and stored in the Storage backend when omitted. */
  authSecret?: string;
}

export interface AppServices {
  auth: AuthService;
  products: ProductStore;
  excel: ExcelStore;
  parties: PartyStore;
  invoices: InvoiceService;
}

type Env = { Variables: { user: AuthUser } };

export function createServices(options: AppOptions): AppServices {
  const auth = new AuthService(options.storage, options.authSecret);
  const products = new ProductStore(options.storage);
  const excel = new ExcelStore(options.storage);
  const parties = new PartyStore(options.storage);
  const invoices = new InvoiceService(products, excel, parties);
  return { auth, products, excel, parties, invoices };
}

/** Builds the API (all routes under /api). Runtime-specific code (static files, listening) lives in the hosts. */
export function createApp(options: AppOptions): { app: Hono<Env>; services: AppServices } {
  const services = createServices(options);
  const { auth, products, invoices, excel, parties } = services;
  const app = new Hono<Env>();

  app.use('/api/*', cors(options.corsOrigins?.length ? { origin: options.corsOrigins } : {}));

  // Never let browsers cache API responses (back/forward cache must not expose data after logout)
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    c.header('Pragma', 'no-cache');
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ message: err.message }, err.status as 400);
    console.error(err);
    return c.json({ message: err.message || 'Internal server error' }, 500);
  });

  // ---- Auth ---------------------------------------------------------------
  app.post('/api/auth/login', async c => {
    await auth.ensureDefaultUser();
    const { username, password } = await body(c.req.raw);
    return c.json(await auth.login(username, password));
  });

  app.post('/api/auth/logout', async c => {
    await auth.logout(extractBearer(c.req.header('Authorization')));
    return c.body(null, 204);
  });

  app.use('/api/*', async (c, next) => {
    const user = await auth.authenticate(c.req.header('Authorization'));
    if (!user) throw new HttpError(401, 'Please sign in');
    c.set('user', user);
    await next();
  });

  app.get('/api/auth/me', c => c.json(c.get('user')));

  app.post('/api/auth/change-password', async c => {
    const { currentPassword, newPassword } = await body(c.req.raw);
    await auth.changePassword(c.get('user').username, currentPassword, newPassword);
    return c.body(null, 204);
  });

  // ---- Products -----------------------------------------------------------
  app.get('/api/products', async c => c.json(await products.list()));

  app.post('/api/products', async c => {
    const { name, variants = [] } = await body(c.req.raw);
    const product = await products.addProduct(name, Array.isArray(variants) ? variants : []);
    await invoices.rewriteAll();
    return c.json(product, 201);
  });

  app.put('/api/products/:id', async c => {
    const { name } = await body(c.req.raw);
    const product = await products.updateProduct(c.req.param('id'), { name });
    await invoices.rewriteAll();
    return c.json(product);
  });

  app.delete('/api/products/:id', async c => {
    const id = c.req.param('id');
    if (await invoices.productHasData(id)) {
      throw new HttpError(409, 'This product has invoice data recorded. Products with data cannot be deleted.');
    }
    await products.removeProduct(id);
    await invoices.rewriteAll();
    return c.body(null, 204);
  });

  app.post('/api/products/:id/variants', async c => {
    const id = c.req.param('id');
    const { name, defaultPrice } = await body(c.req.raw);
    if (await invoices.productHasData(id, '_')) {
      throw new HttpError(409, 'This product already has data as a single item; it cannot be split into variants.');
    }
    const product = await products.addVariant(id, name, defaultPrice);
    await invoices.rewriteAll();
    return c.json(product, 201);
  });

  app.put('/api/products/:id/variants/:variantId', async c => {
    const { name, defaultPrice } = await body(c.req.raw);
    const product = await products.updateVariant(c.req.param('id'), c.req.param('variantId'), { name, defaultPrice });
    if (name !== undefined) await invoices.rewriteAll();
    return c.json(product);
  });

  app.delete('/api/products/:id/variants/:variantId', async c => {
    const id = c.req.param('id');
    const variantId = c.req.param('variantId');
    if (await invoices.productHasData(id, variantId)) {
      throw new HttpError(409, 'This variant has invoice data recorded and cannot be deleted.');
    }
    const product = await products.removeVariant(id, variantId);
    await invoices.rewriteAll();
    return c.json(product);
  });

  // ---- Years / invoices ----------------------------------------------------
  app.get('/api/years', async c => c.json(await invoices.years()));

  app.get('/api/invoices', async c => {
    const year = parseYear(c.req.query('year') ?? new Date().getFullYear());
    const monthRaw = c.req.query('month');
    const month = monthRaw ? Number(monthRaw) : undefined;
    if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) throw new HttpError(400, 'Invalid month');
    return c.json(await invoices.list(year, month));
  });

  app.get('/api/invoices/:year/:invoiceNumber', async c =>
    c.json(await invoices.get(parseYear(c.req.param('year')), c.req.param('invoiceNumber')))
  );

  app.post('/api/invoices', async c => c.json(await invoices.create(await body(c.req.raw)), 201));

  app.put('/api/invoices/:year/:invoiceNumber', async c =>
    c.json(await invoices.update(parseYear(c.req.param('year')), c.req.param('invoiceNumber'), await body(c.req.raw)))
  );

  app.delete('/api/invoices/:year/:invoiceNumber', async c => {
    await invoices.remove(parseYear(c.req.param('year')), c.req.param('invoiceNumber'));
    return c.body(null, 204);
  });

  // ---- Parties ------------------------------------------------------------
  app.get('/api/parties', async c => c.json(await parties.list()));
  app.get('/api/parties/summary', async c => c.json(await invoices.parties(parseYear(c.req.query('year') ?? new Date().getFullYear()))));
  app.post('/api/parties/export', async c => {
    const { year: yearRaw, ids } = await body(c.req.raw);
    const year = parseYear(yearRaw ?? new Date().getFullYear());
    const rows = partyExportRows(await parties.list(), await invoices.parties(year), Array.isArray(ids) ? ids.map(String) : undefined);
    const bytes = await buildPartiesWorkbook(rows, year);
    return c.body(bytes as unknown as ArrayBuffer, 200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="Parties-${year}.xlsx"`
    });
  });
  app.post('/api/parties', async c => {
    const party = await parties.create(await body(c.req.raw));
    // Opening balances seed the running balance, so the workbooks' Balance column must be refreshed
    if (party.openingBalance) await invoices.rewriteAll();
    return c.json(party, 201);
  });
  app.put('/api/parties/:id', async c => {
    const before = await parties.get(c.req.param('id'));
    const party = await parties.update(before.id, await body(c.req.raw));
    if (party.openingBalance !== before.openingBalance || party.name !== before.name) await invoices.rewriteAll();
    return c.json(party);
  });
  app.delete('/api/parties/:id', async c => {
    const before = await parties.get(c.req.param('id'));
    await parties.remove(before.id);
    if (before.openingBalance) await invoices.rewriteAll();
    return c.body(null, 204);
  });

  app.get('/api/dashboard', async c => c.json(await invoices.dashboard(parseYear(c.req.query('year') ?? new Date().getFullYear()))));

  app.get('/api/export/:year', async c => {
    const year = parseYear(c.req.param('year'));
    await invoices.ensureYear(year);
    const bytes = await excel.getYearFile(year);
    if (!bytes) throw new HttpError(404, 'No data for this year');
    return c.body(bytes as unknown as ArrayBuffer, 200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${yearKey(year)}"`
    });
  });

  app.notFound(c => c.json({ message: 'Not found' }, 404));

  return { app, services };
}

async function body(req: Request): Promise<any> {
  try {
    return (await req.json()) ?? {};
  } catch {
    return {};
  }
}

function extractBearer(header: string | undefined): string | null {
  return header?.startsWith('Bearer ') ? header.slice(7).trim() || null : null;
}

export function parseYear(v: unknown): number {
  const year = Number(v);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'Invalid year');
  return year;
}

