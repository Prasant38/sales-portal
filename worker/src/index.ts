import './runtime-fixes';
import { createApp } from '@portal/core';
import { R2Storage } from './r2Storage';

export interface Env {
  BUCKET: R2Bucket;
  AUTH_SECRET?: string;
  CORS_ORIGIN?: string;
}

let cached: { env: Env; fetch: (req: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response> } | null = null;

function appFor(env: Env) {
  if (cached && cached.env === env) return cached.fetch;
  const corsOrigins = (env.CORS_ORIGIN ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const { app } = createApp({ storage: new R2Storage(env.BUCKET), corsOrigins, authSecret: env.AUTH_SECRET });
  cached = { env, fetch: app.fetch };
  return cached.fetch;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    // Non-/api requests are served by the static assets binding (see wrangler.jsonc run_worker_first)
    return appFor(env)(request, env, ctx);
  }
} satisfies ExportedHandler<Env>;
