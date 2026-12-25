/**
 * Base URL of the API, e.g. "https://api.example.com". Empty string means same origin
 * (dev server proxy / Express serving the built client). Set at build time with the
 * API_BASE_URL environment variable (see scripts/build.mjs).
 */
export const API_BASE = (typeof API_BASE_URL === 'string' ? API_BASE_URL : '').replace(/\/+$/, '');

export const API_URL = `${API_BASE}/api`;
