import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { DEFAULT_API_BASE_URL, isFloorRole, normalizeBaseUrl } from './utils';

const STORAGE_BASE_URL_KEY = '@waiter_app_api_base_url';
const STORAGE_SESSION_KEY = '@waiter_app_session';
const SECURE_TOKEN_KEY = 'waiter_app_auth_token';

export interface StaffUser {
  id: string;
  restaurant_id: string;
  name: string;
  role: string;
  email?: string;
  phone?: string;
  shift?: string;
  assigned_section?: string;
  login_id?: string;
  is_on_duty?: boolean;
}

export interface AuthSession {
  token: string;
  user: StaffUser;
}

export type ServiceRequestType =
  | 'CALL_WAITER'
  | 'WATER'
  | 'CUTLERY'
  | 'BILL'
  | 'CUSTOM'
  | 'ORDER_READY'
  | string;

export interface ServiceRequest {
  id: string;
  restaurant_id: string;
  table_id: string;
  table_number?: string | null;
  seating_session_id?: string | null;
  assigned_waiter_id?: string | null;
  request_type: ServiceRequestType;
  note?: string | null;
  status: 'PENDING' | 'ACKNOWLEDGED' | 'DONE' | string;
  acknowledged_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RestaurantTable {
  id: string;
  restaurant_id: string;
  table_number: string;
  capacity: number;
  section: string;
  status: string;
  active_order_id?: string | null;
  assigned_staff_id?: string | null;
  assigned_waiter_id?: string | null;
  assigned_waiter_name?: string | null;
  current_seating_session_id?: string | null;
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id?: string | null;
  item_name: string;
  quantity: number;
  unit_price_paise: number;
  total_paise: number;
  notes?: string | null;
  status: string;
}

export interface Order {
  id: string;
  order_number: string;
  order_type: string;
  status: string;
  payment_status: string;
  table_id?: string | null;
  seating_session_id?: string | null;
  assigned_waiter_id?: string | null;
  total_amount_paise: number;
  notes?: string | null;
  items: OrderItem[];
  created_at: string;
  updated_at: string;
}

export interface MenuCategory {
  id: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export interface MenuItem {
  id: string;
  category_id?: string | null;
  name: string;
  description?: string | null;
  base_price_paise: number;
  is_veg: boolean;
  is_available: boolean;
}

export interface CreateOrderPayload {
  order_type: 'dine_in';
  table_id: string;
  seating_session_id?: string | null;
  idempotency_key?: string;
  items: Array<{
    menu_item_id: string;
    item_name: string;
    quantity: number;
    unit_price_paise: number;
    notes?: string;
  }>;
  notes?: string;
}

export interface CreatedOrder {
  id: string;
  order_number: string;
  status: string;
  total_amount_paise: number;
}

let cachedBaseUrl: string | null = null;
let cachedToken: string | null = null;
let sessionExpiredHandler: (() => void) | null = null;

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  sessionExpiredHandler = handler;
}

function isJwtExpired(token: string): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const json =
      typeof globalThis.atob === 'function'
        ? globalThis.atob(b64 + pad)
        : '';
    if (!json) return false;
    const payload = JSON.parse(json) as { exp?: number };
    return typeof payload?.exp === 'number' && payload.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

async function expireSession(): Promise<void> {
  await clearSession();
  sessionExpiredHandler?.();
}

export async function getApiBaseUrl(): Promise<string> {
  if (cachedBaseUrl) return cachedBaseUrl;
  const stored = await AsyncStorage.getItem(STORAGE_BASE_URL_KEY);
  cachedBaseUrl = stored ? normalizeBaseUrl(stored) : DEFAULT_API_BASE_URL;
  return cachedBaseUrl;
}

export async function setApiBaseUrl(url: string): Promise<string> {
  const normalized = normalizeBaseUrl(url);
  cachedBaseUrl = normalized;
  await AsyncStorage.setItem(STORAGE_BASE_URL_KEY, normalized);
  return normalized;
}

async function saveSecureToken(token: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync(SECURE_TOKEN_KEY, token);
  } catch {
    // Best-effort fallback when SecureStore is unavailable
  }
}

async function readSecureToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    return await SecureStore.getItemAsync(SECURE_TOKEN_KEY);
  } catch {
    return null;
  }
}

async function deleteSecureToken(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync(SECURE_TOKEN_KEY);
  } catch {
    // Ignore
  }
}

async function persistSession(session: AuthSession): Promise<void> {
  cachedToken = session.token;
  await saveSecureToken(session.token);
  const toStore =
    Platform.OS === 'web'
      ? session
      : { ...session, token: '' };
  await AsyncStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(toStore));
}

export async function getSavedSession(): Promise<AuthSession | null> {
  const raw = await AsyncStorage.getItem(STORAGE_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AuthSession;
    const secureTok = await readSecureToken();
    const token = secureTok || parsed?.token;
    if (!token || !parsed?.user?.id || !isFloorRole(parsed.user.role) || isJwtExpired(token)) {
      await clearSession();
      return null;
    }
    // Migrate legacy plaintext token out of AsyncStorage on native
    if (Platform.OS !== 'web' && parsed.token && !secureTok) {
      await persistSession({ ...parsed, token });
    }
    cachedToken = token;
    return { ...parsed, token };
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  cachedToken = null;
  await deleteSecureToken();
  await AsyncStorage.removeItem(STORAGE_SESSION_KEY);
}

export async function updateSessionUser(patch: Partial<StaffUser>): Promise<AuthSession | null> {
  const current = await getSavedSession();
  if (!current) return null;
  const next: AuthSession = { ...current, user: { ...current.user, ...patch } };
  await persistSession(next);
  return next;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const baseUrl = await getApiBaseUrl();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (cachedToken) {
    headers.Authorization = `Bearer ${cachedToken}`;
  }

  const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/login')) {
      await expireSession();
    }
    const rawErr =
      (typeof json?.error === 'string' ? json.error : json?.error?.message) ||
      json?.message ||
      json?.data?.message ||
      `Request failed (${res.status})`;
    throw new Error(String(rawErr));
  }

  return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
}

export async function verifySession(): Promise<void> {
  await request('/auth/me');
}

export async function loginStaff(loginId: string, password: string): Promise<AuthSession> {
  const data = await request<AuthSession>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login_id: loginId.trim(), password }),
  });

  if (!isFloorRole(data?.user?.role)) {
    throw new Error('Access restricted to floor staff (Waiter, Captain, Staff, Manager, Admin).');
  }

  await persistSession(data);
  return data;
}

export async function registerPushToken(pushToken: string, platform: string): Promise<void> {
  await request('/staff/push-token', {
    method: 'POST',
    body: JSON.stringify({ push_token: pushToken, platform }),
  });
}

export async function deletePushToken(pushToken?: string | null): Promise<void> {
  await request('/staff/push-token', {
    method: 'DELETE',
    body: JSON.stringify(pushToken ? { push_token: pushToken } : {}),
  });
}

export async function setDutyStatus(
  isOnDuty: boolean
): Promise<{ staff_id: string; is_on_duty: boolean }> {
  return request<{ staff_id: string; is_on_duty: boolean }>('/staff/duty-status', {
    method: 'POST',
    body: JSON.stringify({ is_on_duty: isOnDuty }),
  });
}

export interface StaffPayrollEntry {
  id: string;
  entry_type?: string;
  type?: string;
  amount_paise?: number;
  amount?: number;
  note?: string | null;
  notes?: string | null;
  entry_date?: string | null;
  date?: string | null;
  created_at?: string;
  [key: string]: unknown;
}

export interface StaffCalendarDay {
  date: string;
  attendance_status: string | null;
  orders_served_count: number;
  tables_served_count: number;
  sales_total_paise: number;
}

export interface StaffMeSummary {
  month?: string;
  days?: StaffCalendarDay[];
  profile: {
    id: string;
    name: string;
    role: string;
    login_id?: string | null;
    phone?: string | null;
    shift?: string | null;
    assigned_section?: string | null;
    is_on_duty: boolean;
  };
  attendance: {
    cycle_start_date: string;
    cycle_end_date: string;
    present_days: number;
    half_days: number;
    absent_days: number;
    leave_days: number;
  };
  performance: {
    tables_served_count: number;
    orders_served_count: number;
    active_claimed_tables_count: number;
  };
  payroll_entries: StaffPayrollEntry[];
}

export async function getMySummary(month?: string): Promise<StaffMeSummary> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  return request<StaffMeSummary>(`/staff/me/summary${qs}`);
}

export async function updateMyProfile(phone: string): Promise<{ phone?: string | null }> {
  return request<{ phone?: string | null }>('/staff/me/profile', {
    method: 'PUT',
    body: JSON.stringify({ phone }),
  });
}

export async function changeMyPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  await request('/staff/me/password', {
    method: 'PUT',
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });
}

export async function releaseAllMyTables(
  tableIds: string[]
): Promise<{ released: number; failed: number }> {
  const results = await Promise.allSettled(tableIds.map((id) => releaseTable(id)));
  const released = results.filter((r) => r.status === 'fulfilled').length;
  return { released, failed: results.length - released };
}

export interface StaffPerformanceRow {
  staff_id: string;
  name: string;
  orders_count?: number;
  total_sales_paise?: number;
  [key: string]: unknown;
}

export async function staffPerformance(month?: string): Promise<StaffPerformanceRow[]> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  return request<StaffPerformanceRow[]>(`/restaurants/staff/performance${qs}`);
}

export async function listServiceRequests(status = 'ACTIVE'): Promise<ServiceRequest[]> {
  return request<ServiceRequest[]>(`/service-requests?status=${encodeURIComponent(status)}`);
}

export async function ackServiceRequest(id: string): Promise<ServiceRequest> {
  return request<ServiceRequest>(`/service-requests/${encodeURIComponent(id)}/ack`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function doneServiceRequest(id: string): Promise<ServiceRequest> {
  return request<ServiceRequest>(`/service-requests/${encodeURIComponent(id)}/done`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function listTables(): Promise<RestaurantTable[]> {
  return request<RestaurantTable[]>('/tables');
}

export async function claimTable(tableId: string): Promise<RestaurantTable> {
  return request<RestaurantTable>(`/tables/${encodeURIComponent(tableId)}/claim`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function releaseTable(tableId: string): Promise<RestaurantTable> {
  return request<RestaurantTable>(`/tables/${encodeURIComponent(tableId)}/release`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function listMenuCategories(): Promise<MenuCategory[]> {
  return request<MenuCategory[]>('/menu/categories');
}

export async function listMenuItems(): Promise<MenuItem[]> {
  return request<MenuItem[]>('/menu/items');
}

export async function createDineInOrder(payload: CreateOrderPayload): Promise<CreatedOrder> {
  return request<CreatedOrder>('/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listActiveOrders(): Promise<Order[]> {
  const res = await request<Order[] | { items?: Order[] }>('/orders?days=1');
  if (Array.isArray(res)) return res;
  return Array.isArray(res?.items) ? res.items : [];
}

export async function markOrderReadyServed(orderId: string): Promise<Order> {
  return request<Order>(`/orders/${encodeURIComponent(orderId)}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status: 'SERVED' }),
  });
}

export interface SseEvent {
  event: string;
  [key: string]: unknown;
}

/**
 * Connects to GET /events SSE stream using XMLHttpRequest (supports Bearer header on RN).
 * Buffers partial lines, auto-reconnects on drop, and calls onEvent for each parsed JSON frame.
 */
export function subscribeToEvents(
  onEvent: (evt: SseEvent) => void,
  onDisconnect?: () => void
): () => void {
  let closed = false;
  let xhr: XMLHttpRequest | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (closed) return;
    const baseUrl = await getApiBaseUrl();
    if (closed || !cachedToken) return;

    let processedLength = 0;
    let lineBuffer = '';
    const req = new XMLHttpRequest();
    xhr = req;
    req.open('GET', `${baseUrl}/events`, true);
    req.setRequestHeader('Authorization', `Bearer ${cachedToken}`);
    req.setRequestHeader('Accept', 'text/event-stream');

    req.onprogress = () => {
      if (closed || xhr !== req) return;
      const chunk = req.responseText.slice(processedLength);
      processedLength = req.responseText.length;
      if (!chunk) return;
      lineBuffer += chunk;
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload) continue;
        try {
          const parsed = JSON.parse(payload) as SseEvent;
          if (parsed?.event) {
            onEvent(parsed);
          } else if (parsed && parsed.id && parsed.order_number) {
            onEvent({ ...parsed, event: 'ORDER_CREATED' });
          }
        } catch {
          // Ignore malformed keepalive frames
        }
      }
      // Cap XHR responseText memory on long shifts by recycling after 512 KB
      if (processedLength > 512 * 1024) {
        req.abort();
        scheduleReconnect();
      }
    };

    const scheduleReconnect = () => {
      if (closed || xhr !== req) return;
      if (req.status === 401) {
        closed = true;
        void expireSession();
        return;
      }
      onDisconnect?.();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, 2500);
    };

    req.onerror = scheduleReconnect;
    req.onloadend = scheduleReconnect;
    req.send();
  };

  void connect();

  return () => {
    closed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    xhr?.abort();
    xhr = null;
  };
}
