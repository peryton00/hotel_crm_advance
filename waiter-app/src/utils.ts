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

export function parseUtcMs(raw: string): number {
  const trimmed = (raw || '').trim();
  if (!trimmed) return Number.NaN;
  const iso =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed) && !trimmed.endsWith('Z')
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
  return Date.parse(iso);
}

export function getElapsedSeconds(createdAtIso: string, nowMs = Date.now()): number {
  const createdMs = parseUtcMs(createdAtIso);
  if (Number.isNaN(createdMs)) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / 1000));
}

export function formatOrderNumber(orderNumber: string, maxLen = 10): string {
  const raw = (orderNumber || '').trim();
  if (!raw) return '—';
  if (raw.length <= maxLen) return raw;
  return `${raw.slice(0, maxLen)}...`;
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

export function generateIdempotencyKey(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj?.randomUUID) {
    return cryptoObj.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isActiveUnpaidOrder(order: {
  status: string;
  payment_status?: string | null;
}): boolean {
  const status = (order.status || '').toUpperCase();
  const payment = (order.payment_status || '').toUpperCase();
  if (payment === 'PAID' || payment === 'REFUNDED') return false;
  return status !== 'CANCELLED' && status !== 'COMPLETED';
}

export function formatOrderStatusLabel(status: string): string {
  switch ((status || '').toUpperCase()) {
    case 'NEW':
    case 'PENDING':
    case 'CONFIRMED':
      return 'New';
    case 'PREPARING':
    case 'IN_PROGRESS':
    case 'STARTED':
      return 'Started';
    case 'READY':
      return 'Ready';
    case 'SERVED':
      return 'Served';
    default:
      return status || 'New';
  }
}

export function filterOrderableTables<
  T extends { assigned_waiter_id?: string | null; status: string }
>(tables: T[], userId: string): T[] {
  return tables.filter(
    (t) =>
      t.assigned_waiter_id === userId ||
      (!t.assigned_waiter_id && t.status.toUpperCase() === 'AVAILABLE')
  );
}
