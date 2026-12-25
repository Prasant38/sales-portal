import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from '@portal/core';
import fs from 'fs';
import path from 'path';
import { FsStorage } from './fsStorage';

const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '..', '..', 'data');
const PORT = Number(process.env.PORT) || 3000;
const corsOrigins = (process.env.CORS_ORIGIN ?? '').split(',').map(s => s.trim()).filter(Boolean);

const { app, services } = createApp({
  storage: new FsStorage(DATA_DIR),
  corsOrigins,
  authSecret: process.env.AUTH_SECRET
});

// ---- Static client (production build) -------------------------------------
const clientDist = path.resolve(__dirname, '..', '..', 'client', 'dist', 'client', 'browser');
if (fs.existsSync(clientDist)) {
  const indexHtml = fs.readFileSync(path.join(clientDist, 'index.html'), 'utf8');
  app.use('/*', serveStatic({ root: path.relative(process.cwd(), clientDist) || '.' }));
  app.get('/*', c => c.html(indexHtml, 200, { 'Cache-Control': 'no-store' }));
}

async function start() {
  if (await services.auth.ensureDefaultUser()) console.log('Created default user admin / admin');
  const year = new Date().getFullYear();
  if (await services.invoices.ensureYear(year)) console.log(`Created ${year}Data.xlsx`);
  // Check once an hour so a new year's workbook appears automatically even if the server keeps running
  setInterval(() => services.invoices.ensureYear(new Date().getFullYear()).catch(err => console.error(err)), 60 * 60 * 1000);
  serve({ fetch: app.fetch, port: PORT }, () => console.log(`API listening on http://localhost:${PORT} (data: ${DATA_DIR})`));
}

start().catch(err => {
  console.error(err);
  process.exit(1);
});
