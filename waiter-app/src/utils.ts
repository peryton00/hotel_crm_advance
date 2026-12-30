export const DEFAULT_API_BASE_URL = 'https://hotel-crm-advance.onrender.com/api/v1';

export const FLOOR_ROLES = new Set(['WAITER', 'CAPTAIN', 'STAFF', 'MANAGER', 'ADMIN']);

export function isFloorRole(role: string | null | undefined): boolean {
  if (!role) return false;
  return FLOOR_ROLES.has(role.trim().toUpperCase());
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_API_BASE_URL;
  if (trimmed.endsWith('/api/v1')) return trimmed;
  return `${trimmed}/api/v1`;
}

export function formatLocalLanUrl(ipOrHost: string, port = '3000'): string {
  const host = ipOrHost.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!host) return DEFAULT_API_BASE_URL;
  const hostWithPort = host.includes(':') ? host : `${host}:${port}`;
  return `http://${hostWithPort}/api/v1`;
}

export function getElapsedSeconds(createdAtIso: string, nowMs = Date.now()): number {
  const createdMs = Date.parse(createdAtIso);
  if (Number.isNaN(createdMs)) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / 1000));
}

export function isUrgentAlert(createdAtIso: string, nowMs = Date.now()): boolean {
  return getElapsedSeconds(createdAtIso, nowMs) > 90;
}

export function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatPaise(paise: number): string {
  const rupees = (paise || 0) / 100;
  return `₹${rupees.toFixed(rupees % 1 === 0 ? 0 : 2)}`;
}
