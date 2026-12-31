import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { describe, it, expect, vi } from 'vitest';
import { RestaurantDataService } from './restaurant-data.service';
import { groupOrdersIntoSessions } from '../../core/models/order-session';

describe('waiter assignment & realtime sync', () => {
  function fixture() {
    const put = vi.fn(() => of({ data: {} }));
    const pos = Object.assign(Object.create(RestaurantDataService.prototype), {
      tables: signal([{ id: 'tbl-1', number: 'T-01', status: 'OCCUPIED', orderingEnabled: true }]),
      orders: signal([
        {
          id: 'ord-1',
          orderNumber: 'ORD-001',
          tableId: 'tbl-1',
          seatingSessionId: 'sess-1',
          status: 'PREPARING',
          paymentStatus: 'UNPAID',
          subtotal: 100,
          taxAmount: 5,
          discountAmount: 0,
          totalAmount: 105,
          createdAt: '2026-12-30T10:00:00Z',
        },
      ]),
      staffMembers: signal([{ id: 'w-1', name: 'Aarav', role: 'WAITER', status: 'ACTIVE' }]),
      api: { put },
    });
    return { pos, put };
  }

  it('assigns and unassigns a waiter on a table and rolls back on failure', async () => {
    const { pos, put } = fixture();
    put.mockReturnValueOnce(of({ data: { id: 'tbl-1', assigned_waiter_id: 'w-1' } }));
    const ok = await pos.assignWaiterToTable('tbl-1', 'w-1');
    expect(ok.success).toBe(true);
    expect(pos.tables()[0].assignedWaiterId).toBe('w-1');
    expect(pos.tables()[0].assignedWaiterName).toBe('Aarav');

    put.mockReturnValueOnce(throwError(() => ({ error: { message: 'Forbidden' } })));
    const fail = await pos.assignWaiterToTable('tbl-1', null);
    expect(fail.success).toBe(false);
    expect(pos.tables()[0].assignedWaiterId).toBe('w-1');
  });

  it('assigns a waiter on an order and propagates to session group', async () => {
    const { pos, put } = fixture();
    put.mockReturnValueOnce(of({ data: { order: { id: 'ord-1', assigned_waiter_id: 'w-1' } } }));
    const ok = await pos.assignWaiterToOrder('ord-1', 'w-1');
    expect(ok.success).toBe(true);
    expect(pos.orders()[0].assignedWaiterId).toBe('w-1');
    expect(pos.orders()[0].assignedWaiterName).toBe('Aarav');
    expect(pos.orders()[0].serverStaffId).toBe('w-1');
    expect(put).toHaveBeenCalledWith('/orders/ord-1/assign-waiter', { assigned_waiter_id: 'w-1' });
    expect(put).toHaveBeenCalledWith('/orders/ord-1/server', { server_staff_id: 'w-1' });

    const sessions = groupOrdersIntoSessions(pos.orders());
    expect(sessions[0].assignedWaiterId).toBe('w-1');
    expect(sessions[0].assignedWaiterName).toBe('Aarav');
  });

  it('assignOrderServer keeps assignedWaiterId and serverStaffId synchronized', async () => {
    const { pos, put } = fixture();
    put.mockReturnValueOnce(of({ data: {} }));
    const ok = await pos.assignOrderServer('ord-1', 'w-1');
    expect(ok.success).toBe(true);
    expect(pos.orders()[0].serverStaffId).toBe('w-1');
    expect(pos.orders()[0].assignedWaiterId).toBe('w-1');
    expect(pos.orders()[0].assignedWaiterName).toBe('Aarav');
  });

  it('handles TABLE_WAITER_ASSIGNED realtime event', () => {
    const { pos } = fixture();
    pos.handleRealtimeStreamMessage({
      event: 'TABLE_WAITER_ASSIGNED',
      table_id: 'tbl-1',
      assigned_waiter_id: 'w-1',
    });
    expect(pos.tables()[0].assignedWaiterId).toBe('w-1');
    expect(pos.tables()[0].assignedWaiterName).toBe('Aarav');

    pos.handleRealtimeStreamMessage({
      event: 'TABLE_WAITER_ASSIGNED',
      table_id: 'tbl-1',
      assigned_waiter_id: null,
    });
    expect(pos.tables()[0].assignedWaiterId).toBeUndefined();
    expect(pos.tables()[0].assignedWaiterName).toBeUndefined();
  });
});
