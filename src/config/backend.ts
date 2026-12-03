export const DEFAULT_CF_WORKER_URL = 'https://wetalks-backend.mozunbu0123.workers.dev';

function sanitizeBaseUrl(raw: string | undefined | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return '';
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate) && !/^wss?:\/\//i.test(candidate)) {
    candidate = 'https://' + candidate.replace(/^\/+/, '');
  }
  candidate = candidate.replace(/\/api\/wetalks.*$/i, '').replace(/\/+$/, '');
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ws:' && u.protocol !== 'wss:') {
      return '';
    }
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    return u.origin + cleanPath;
  } catch {
    return '';
  }
}

export function parseWorkerUrlList(raw: string | undefined | null): string[] {
  const parts = String(raw || '')
    .split(/[\s,;]+/)
    .map((part) => sanitizeBaseUrl(part))
    .filter(Boolean);
  return Array.from(new Set(parts));
}

const metaEnv = (typeof import.meta !== 'undefined' ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env : undefined) || {};

const ENV_API_BASE_URLS = parseWorkerUrlList(metaEnv.VITE_API_BASE_URL);
export const ENV_API_BASE_URL = ENV_API_BASE_URLS[0] || '';

export const ENV_WS_BASE_URL = (() => {
  const raw = metaEnv.VITE_WS_BASE_URL || '';
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const normalized = sanitizeBaseUrl(trimmed);
  if (!normalized) return '';
  return normalized.replace(/^http/i, 'ws');
})();

export function isGitHubPagesHost(): boolean {
  try {
    return Boolean(typeof window !== 'undefined' && window.location?.hostname?.endsWith('github.io'));
  } catch {
    return false;
  }
}

const CF_COOLDOWN_KEY = 'wetalks_cf_url_cooldowns_v1';

function readWorkerCooldowns(): Record<string, number> {
  try {
    const raw = localStorage.getItem(CF_COOLDOWN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getSavedWorkerUrls(): string[] {
  const list: string[] = [];
  try {
    const saved = localStorage.getItem('wetalks_cloudflare_url');
    for (const u of parseWorkerUrlList(saved)) {
      if (!list.includes(u)) list.push(u);
    }
  } catch {}
  for (const u of ENV_API_BASE_URLS) {
    if (!list.includes(u)) list.push(u);
  }
  if (list.length === 0) {
    list.push(DEFAULT_CF_WORKER_URL);
  }
  return list;
}

export function markWorkerUrlCooldown(url: string, durationMs = 120000): void {
  const clean = sanitizeBaseUrl(url);
  if (!clean) return;
  try {
    const now = Date.now();
    const map = readWorkerCooldowns();
    for (const k of Object.keys(map)) {
      if (!map[k] || map[k] <= now) delete map[k];
    }
    map[clean] = now + Math.max(5000, durationMs);
    localStorage.setItem(CF_COOLDOWN_KEY, JSON.stringify(map));
  } catch {}
}

export function rotateWorkerUrlOnRateLimit(failedUrl: string, durationMs = 180000): string {
  markWorkerUrlCooldown(failedUrl, durationMs);
  return getSavedWorkerUrl();
}

export function getSavedWorkerUrl(): string {
  const urls = getSavedWorkerUrls();
  if (urls.length <= 1) return urls[0] || DEFAULT_CF_WORKER_URL;
  const now = Date.now();
  const cooldowns = readWorkerCooldowns();
  const healthy = urls.find((u) => !(cooldowns[u] && cooldowns[u] > now));
  return healthy || urls[0] || DEFAULT_CF_WORKER_URL;
}

export function resolveApiBaseUrl(): string {
  if (typeof window === 'undefined') return ENV_API_BASE_URL || '';
  if (isGitHubPagesHost()) {
    return getSavedWorkerUrl() || ENV_API_BASE_URL;
  }
  try {
    const backend =
      localStorage.getItem('wetalks_backend_type_v2') ||
      localStorage.getItem('wetalks_backend_type') ||
      '';
    if (backend === 'cloudflare') {
      return getSavedWorkerUrl();
    }
  } catch {}
  if (ENV_API_BASE_URL) return ENV_API_BASE_URL;
  return window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '';
}

export function resolveWeTalksApiBaseUrl(): string {
  if (typeof window === 'undefined') return ENV_API_BASE_URL || DEFAULT_CF_WORKER_URL;
  let backend = '';
  try {
    backend =
      localStorage.getItem('wetalks_backend_type_v2') ||
      localStorage.getItem('wetalks_backend_type') ||
      'cloudflare';
  } catch {
    backend = 'cloudflare';
  }
  if (backend === 'supabase') return '';
  if (isGitHubPagesHost()) {
    return getSavedWorkerUrl() || ENV_API_BASE_URL;
  }
  if (backend === 'cloudflare') {
    return getSavedWorkerUrl();
  }
  if (ENV_API_BASE_URL) return ENV_API_BASE_URL;
  return window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '';
}

export function resolveWsBaseUrl(): string {
  if (ENV_WS_BASE_URL) return ENV_WS_BASE_URL;
  try {
    const custom = sanitizeBaseUrl(localStorage.getItem('webos_ws_origin'));
    if (custom) return custom.replace(/^http/i, 'ws');
  } catch {}
  if (isGitHubPagesHost()) {
    if (ENV_API_BASE_URL && !ENV_API_BASE_URL.includes('.workers.dev')) {
      return ENV_API_BASE_URL.replace(/^http/i, 'ws');
    }
    return '';
  }
  try {
    if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
      return window.location.origin.replace(/^http/i, 'ws');
    }
  } catch {}
  return '';
}

export function buildApiUrl(endpoint: string): string {
  if (!endpoint.startsWith('/')) return endpoint;
  const base = resolveApiBaseUrl();
  return base ? `${base}${endpoint}` : endpoint;
}
