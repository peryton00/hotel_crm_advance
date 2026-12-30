import { describe, expect, it } from 'vitest';
import { KdsBoardComponent } from './kds-board.component';
import { Order } from '../../../core/models/order.model';

describe('KdsBoardComponent helpers', () => {
  const kds = KdsBoardComponent.prototype;

  it('advances kitchen statuses in order', () => {
    expect(kds.nextStatus('PENDING')).toBe('ACCEPTED');
    expect(kds.nextStatus('ACCEPTED')).toBe('PREPARING');
    expect(kds.nextStatus('PREPARING')).toBe('READY');
    expect(kds.nextStatus('READY')).toBe('SERVED');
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
});
