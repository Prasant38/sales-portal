import './runtime-fixes';
import { createApp, Storage } from '@portal/core';
import { D1Storage } from './d1Storage';
import { R2Storage } from './r2Storage';

export interface Env {
  /** D1 database (default, free tier) */
  DB?: D1Database;
  /** Optional R2 bucket; used instead of D1 when bound */
  BUCKET?: R2Bucket;
  AUTH_SECRET?: string;
  CORS_ORIGIN?: string;
}

let cached: { env: Env; fetch: (req: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response> } | null = null;

function storageFor(env: Env): Storage {
  if (env.BUCKET) return new R2Storage(env.BUCKET);
  if (env.DB) return new D1Storage(env.DB);
  throw new Error('No storage binding configured: add a D1 database (DB) or an R2 bucket (BUCKET) in wrangler.jsonc');
}

function appFor(env: Env) {
  if (cached && cached.env === env) return cached.fetch;
  const corsOrigins = (env.CORS_ORIGIN ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const { app } = createApp({ storage: storageFor(env), corsOrigins, authSecret: env.AUTH_SECRET });
  cached = { env, fetch: app.fetch };
  return cached.fetch;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    // Non-/api requests are served by the static assets binding (see wrangler.jsonc run_worker_first)
    return appFor(env)(request, env, ctx);
  }
} satisfies ExportedHandler<Env>;
