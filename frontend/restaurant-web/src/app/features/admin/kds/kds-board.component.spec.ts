import { describe, expect, it } from 'vitest';
import { KdsBoardComponent } from './kds-board.component';
import { Order } from '../../../core/models/order.model';

describe('KdsBoardComponent helpers', () => {
  const kds = KdsBoardComponent.prototype;

  it('uses only two KDS actions: Started (PREPARING) and Ready (READY)', () => {
    expect(kds.nextStatus('PENDING')).toBe('PREPARING');
    expect(kds.nextStatus('ACCEPTED')).toBe('PREPARING');
    expect(kds.nextStatus('PREPARING')).toBe('READY');
    expect(kds.nextActionLabel('PENDING')).toBe('Started');
    expect(kds.nextActionLabel('ACCEPTED')).toBe('Started');
    expect(kds.nextActionLabel('PREPARING')).toBe('Ready');
  });

  it('shortens UUID order numbers for compact kitchen ticket headers', () => {
    expect(kds.shortOrderNumber('ORD-6da1d4c7-3635-4d1c-b34c-4dce06c0143d')).toBe('6DA1D4');
    expect(kds.shortOrderNumber('1042')).toBe('1042');
  });

  it('highlights newly arrived unstarted orders only', () => {
    const mockThis = {
      newlyArrivedIds: () => new Set(['fresh-1']),
      elapsedMinutes: (iso: string) => (iso === 'recent' ? 1 : 12),
    };
    expect(
      kds.isNewArrival.call(mockThis, {
        id: 'fresh-1',
        status: 'PENDING',
        createdAt: 'old',
      } as Order),
    ).toBe(true);
    expect(
      kds.isNewArrival.call(mockThis, {
        id: 'old-1',
        status: 'PENDING',
        createdAt: 'recent',
      } as Order),
    ).toBe(true);
    expect(
      kds.isNewArrival.call(mockThis, {
        id: 'fresh-1',
        status: 'PREPARING',
        createdAt: 'recent',
      } as Order),
    ).toBe(false);
  });

  it('formats dine-in and takeaway source labels', () => {
    const baseOrder = {
      id: '1',
      orderNumber: '101',
      restaurantSlug: 'test',
      customerName: '',
      customerPhone: '',
      items: [],
      subtotal: 0,
      discountAmount: 0,
      taxAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      totalAmount: 0,
      status: 'PENDING',
      paymentStatus: 'UNPAID',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      timeline: [],
    } satisfies Order;

    expect(kds.sourceLabel({ ...baseOrder, orderType: 'DINE_IN', tableNumber: '07' })).toBe(
      'Table 07',
    );
    expect(kds.sourceLabel({ ...baseOrder, orderType: 'TAKEAWAY', pickupReference: 'TK-12' })).toBe(
      'Takeaway · TK-12',
    );
  });

  it('formats portion, variants, and addons into a modifier line', () => {
    expect(
      kds.itemModifiers({
        id: 'i1',
        menuItemId: 'm1',
        name: 'Paneer Tikka',
        selectedPortion: { label: 'Half', price: 180 },
        selectedVariants: [{ groupName: 'Spice', optionName: 'Extra Spicy', priceDelta: 0 }],
        selectedAddons: [{ name: 'Mint Chutney', priceDelta: 20 }],
        unitPrice: 200,
        quantity: 1,
        itemTotal: 200,
      }),
    ).toBe('Half · Extra Spicy · +Mint Chutney');
  });

  it('detects KDS login roles and browser vs Tauri environment', () => {
    const mockAuth = (authenticated: boolean, role: string, chef: boolean) => ({
      auth: {
        isAuthenticated: () => authenticated,
        staffRole: () => role,
        isChef: () => chef,
      },
    });
    expect(kds.isKdsLogin.call(mockAuth(false, 'CHEF', true))).toBe(false);
    expect(kds.isKdsLogin.call(mockAuth(true, 'ADMIN', false))).toBe(false);
    expect(kds.isKdsLogin.call(mockAuth(true, 'HEAD CHEF (KDS)', true))).toBe(true);
    expect(kds.isKdsLogin.call(mockAuth(true, 'SOUS_CHEF', false))).toBe(true);

    expect(kds.isBrowserEnvironment()).toBe(true);
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    try {
      expect(kds.isBrowserEnvironment()).toBe(false);
    } finally {
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });
});
