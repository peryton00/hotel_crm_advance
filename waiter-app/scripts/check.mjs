import assert from 'node:assert/strict';
import {
  DEFAULT_API_BASE_URL,
  formatElapsed,
  formatLocalLanUrl,
  formatPaise,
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

console.log('waiter-app utils check passed');
