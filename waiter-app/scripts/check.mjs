import assert from 'node:assert/strict';
import {
  DEFAULT_API_BASE_URL,
  filterOrderableTables,
  formatElapsed,
  formatLocalLanUrl,
  formatOrderStatusLabel,
  formatPaise,
  generateIdempotencyKey,
  isActiveUnpaidOrder,
  isFloorRole,
  isUrgentAlert,
  normalizeBaseUrl,
} from '../src/utils.ts';

// Floor role gating
assert.equal(isFloorRole('WAITER'), true);
assert.equal(isFloorRole('waiter'), true);
assert.equal(isFloorRole('CAPTAIN'), true);
assert.equal(isFloorRole('STAFF'), true);
assert.equal(isFloorRole('MANAGER'), true);
assert.equal(isFloorRole('ADMIN'), true);
assert.equal(isFloorRole('CHEF'), false);
assert.equal(isFloorRole('KITCHEN'), false);
assert.equal(isFloorRole(''), false);
assert.equal(isFloorRole(null), false);

// API URL normalization
assert.equal(normalizeBaseUrl(''), DEFAULT_API_BASE_URL);
assert.equal(
  normalizeBaseUrl('https://hotel-crm-advance.onrender.com/api/v1/'),
  'https://hotel-crm-advance.onrender.com/api/v1'
);
assert.equal(
  formatLocalLanUrl('192.168.1.42'),
  'http://192.168.1.42:3000/api/v1'
);
assert.equal(
  formatLocalLanUrl('http://192.168.1.42:4000/'),
  'http://192.168.1.42:4000/api/v1'
);

// Elapsed timer & >90s urgency
const now = Date.parse('2026-12-31T00:02:00Z');
assert.equal(isUrgentAlert('2026-12-31T00:00:30Z', now), false); // exactly 90s
assert.equal(isUrgentAlert('2026-12-31T00:00:29Z', now), true);  // 91s -> urgent
assert.equal(formatElapsed(95), '01:35');
assert.equal(formatPaise(24500), '₹245');
assert.equal(formatPaise(24550), '₹245.50');

// Phase 4 helpers: idempotency key, active unpaid orders, status labels, strict table filtering
const key1 = generateIdempotencyKey();
const key2 = generateIdempotencyKey();
assert.match(key1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
assert.notEqual(key1, key2);

assert.equal(isActiveUnpaidOrder({ status: 'READY', payment_status: 'UNPAID' }), true);
assert.equal(isActiveUnpaidOrder({ status: 'SERVED', payment_status: 'PENDING' }), true);
assert.equal(isActiveUnpaidOrder({ status: 'SERVED', payment_status: 'PAID' }), false);
assert.equal(isActiveUnpaidOrder({ status: 'CANCELLED', payment_status: 'UNPAID' }), false);

assert.equal(formatOrderStatusLabel('NEW'), 'New');
assert.equal(formatOrderStatusLabel('PREPARING'), 'Started');
assert.equal(formatOrderStatusLabel('READY'), 'Ready');
assert.equal(formatOrderStatusLabel('SERVED'), 'Served');

const orderable = filterOrderableTables(
  [
    { id: '1', assigned_waiter_id: 'u1', status: 'OCCUPIED' },
    { id: '2', assigned_waiter_id: 'u2', status: 'OCCUPIED' },
    { id: '3', assigned_waiter_id: null, status: 'OCCUPIED' },
    { id: '4', assigned_waiter_id: null, status: 'AVAILABLE' },
  ],
  'u1'
);
assert.deepEqual(
  orderable.map((t) => t.id),
  ['1', '4']
);

console.log('waiter-app utils check passed');
