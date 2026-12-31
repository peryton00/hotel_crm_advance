import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  claimTable,
  listActiveOrders,
  listTables,
  markOrderReadyServed,
  Order,
  releaseTable,
  RestaurantTable,
  StaffUser,
  subscribeToEvents,
} from '../api';
import { ThemeColors, useTheme } from '../theme';
import {
  formatOrderNumber,
  formatOrderStatusLabel,
  formatPaise,
  isActiveUnpaidOrder,
} from '../utils';

interface TablesScreenProps {
  user: StaffUser;
  onOrderForTable: (table: RestaurantTable) => void;
}

export function TablesScreen({ user, onOrderForTable }: TablesScreenProps) {
  const { colors, shared } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailTarget, setDetailTarget] = useState<{
    order: Order;
    table: RestaurantTable;
  } | null>(null);

  const fetchTables = useCallback(async () => {
    try {
      const [tbls, allOrders] = await Promise.all([listTables(), listActiveOrders()]);
      setTables(tbls);
      setOrders(allOrders.filter(isActiveUnpaidOrder));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tables');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchTables();
    const unsub = subscribeToEvents((evt) => {
      if (
        evt.event === 'TABLE_WAITER_ASSIGNED' ||
        evt.event === 'TABLE_STATUS_CHANGED' ||
        evt.event === 'NEW_ORDER' ||
        evt.event === 'ORDER_CREATED' ||
        evt.event === 'ORDER_UPDATED' ||
        evt.event === 'ORDER_STATUS_CHANGED'
      ) {
        void fetchTables();
      }
    });
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void fetchTables();
    });
    return () => {
      unsub();
      appSub.remove();
    };
  }, [fetchTables]);

  async function handleClaim(table: RestaurantTable) {
    setBusyId(table.id);
    setError(null);
    try {
      await claimTable(table.id);
      await fetchTables();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim table');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRelease(table: RestaurantTable) {
    setBusyId(table.id);
    setError(null);
    try {
      await releaseTable(table.id);
      await fetchTables();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not release table');
    } finally {
      setBusyId(null);
    }
  }

  async function handleMarkServed(orderId: string) {
    setBusyId(orderId);
    setError(null);
    try {
      await markOrderReadyServed(orderId);
      await fetchTables();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark order served');
    } finally {
      setBusyId(null);
    }
  }

  const ordersByTable = useMemo(() => {
    const map = new Map<string, Order[]>();
    for (const o of orders) {
      if (!o.table_id) continue;
      const list = map.get(o.table_id) || [];
      list.push(o);
      map.set(o.table_id, list);
    }
    return map;
  }, [orders]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.ink} />
      </View>
    );
  }

  const myTables = tables.filter((t) => t.assigned_waiter_id === user.id);
  const claimableTables = tables.filter(
    (t) =>
      !t.assigned_waiter_id &&
      t.status.toUpperCase() === 'OCCUPIED' &&
      (ordersByTable.get(t.id)?.length ?? 0) > 0
  );
  const lockedTables = tables.filter(
    (t) => Boolean(t.assigned_waiter_id) && t.assigned_waiter_id !== user.id
  );
  const otherTables = tables.filter(
    (t) =>
      !t.assigned_waiter_id &&
      !(t.status.toUpperCase() === 'OCCUPIED' && (ordersByTable.get(t.id)?.length ?? 0) > 0)
  );

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void fetchTables();
          }}
        />
      }
    >
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>My Tables ({myTables.length})</Text>
        {myTables.length === 0 ? (
          <View style={[shared.card, styles.emptyCard]}>
            <Text style={styles.emptyText}>
              No tables assigned yet. Claim an occupied table below to receive its alerts.
            </Text>
          </View>
        ) : (
          myTables.map((t) => {
            const busy = busyId === t.id;
            const tableOrders = ordersByTable.get(t.id) || [];
            return (
              <View key={t.id} style={[shared.card, styles.myTableCard]}>
                <View style={styles.tableCard}>
                  <View style={styles.tableInfo}>
                    <Text style={styles.tableName}>Table {t.table_number}</Text>
                    <Text style={styles.tableMeta}>
                      {t.section} · {t.capacity} seats · {t.status.toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.rowActions}>
                    <Pressable
                      onPress={() => onOrderForTable(t)}
                      style={({ pressed }) => [
                        styles.smallBtn,
                        styles.orderBtn,
                        pressed && shared.pressed,
                      ]}
                    >
                      <Ionicons name="add-circle-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.orderBtnText}>Order</Text>
                    </Pressable>
                    <Pressable
                      disabled={busy}
                      onPress={() => void handleRelease(t)}
                      style={({ pressed }) => [
                        styles.smallBtn,
                        styles.releaseBtn,
                        pressed && shared.pressed,
                      ]}
                    >
                      <Ionicons name="swap-horizontal-outline" size={15} color={colors.ink} />
                      <Text style={styles.releaseBtnText}>Release</Text>
                    </Pressable>
                  </View>
                </View>

                {tableOrders.map((ord) => {
                  const statusLabel = formatOrderStatusLabel(ord.status);
                  const isReady = ord.status.toUpperCase() === 'READY';
                  const ordBusy = busyId === ord.id;
                  return (
                    <Pressable
                      key={ord.id}
                      onPress={() => setDetailTarget({ order: ord, table: t })}
                      style={({ pressed }) => [
                        styles.orderBox,
                        isReady && styles.orderBoxReady,
                        pressed && shared.pressed,
                      ]}
                    >
                      <View style={styles.orderTop}>
                        <Text style={styles.orderNum} numberOfLines={1}>
                          #{formatOrderNumber(ord.order_number)}
                        </Text>
                        <View
                          style={[
                            styles.statusBadge,
                            isReady && styles.statusBadgeReady,
                            statusLabel === 'Started' && styles.statusBadgeStarted,
                            statusLabel === 'Served' && styles.statusBadgeServed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusBadgeText,
                              isReady && { color: colors.success },
                              statusLabel === 'Started' && { color: colors.warn },
                            ]}
                          >
                            {statusLabel}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.orderItems}>
                        {(ord.items || []).map((it) => (
                          <Text key={it.id} style={styles.orderItemText}>
                            {it.quantity}× {it.item_name}
                          </Text>
                        ))}
                      </View>

                      <View style={styles.orderBottom}>
                        <Text style={[styles.orderTotal, shared.tabular]}>
                          {formatPaise(ord.total_amount_paise)} · Tap for detail
                        </Text>
                        {isReady ? (
                          <Pressable
                            disabled={ordBusy}
                            onPress={(e) => {
                              e.stopPropagation();
                              void handleMarkServed(ord.id);
                            }}
                            style={({ pressed }) => [
                              styles.servedBtn,
                              pressed && shared.pressed,
                              ordBusy && { opacity: 0.6 },
                            ]}
                          >
                            <Text style={styles.servedBtnText}>
                              {ordBusy ? 'Updating...' : 'Mark Served'}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            );
          })
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>
          Available to Claim ({claimableTables.length})
        </Text>
        {claimableTables.length === 0 ? (
          <View style={[shared.card, styles.emptyCard]}>
            <Text style={styles.emptyText}>
              No unassigned tables with active orders right now.
            </Text>
          </View>
        ) : (
          claimableTables.map((t) => {
            const busy = busyId === t.id;
            const activeCount = ordersByTable.get(t.id)?.length ?? 0;
            return (
              <View key={t.id} style={[shared.card, styles.tableCard]}>
                <View style={styles.tableInfo}>
                  <Text style={styles.tableName}>Table {t.table_number}</Text>
                  <Text style={styles.tableMeta}>
                    {t.section} · {t.capacity} seats · {activeCount} active{' '}
                    {activeCount === 1 ? 'order' : 'orders'}
                  </Text>
                </View>
                <Pressable
                  disabled={busy}
                  onPress={() => void handleClaim(t)}
                  style={({ pressed }) => [
                    styles.smallBtn,
                    styles.claimBtn,
                    pressed && shared.pressed,
                  ]}
                >
                  <Text style={styles.claimBtnText}>Take Table</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </View>

      {lockedTables.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            Claimed by Other Waiters ({lockedTables.length})
          </Text>
          {lockedTables.map((t) => (
            <View key={t.id} style={[shared.card, styles.tableCard, styles.lockedCard]}>
              <View style={styles.tableInfo}>
                <Text style={styles.tableName}>Table {t.table_number}</Text>
                <Text style={styles.tableMeta}>
                  {t.section} · Taken by {t.assigned_waiter_name || 'Waiter'}
                </Text>
              </View>
              <View style={styles.lockedBadge}>
                <Ionicons name="lock-closed-outline" size={13} color={colors.muted} />
                <Text style={styles.lockedBadgeText}>Locked</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {otherTables.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Other Tables ({otherTables.length})</Text>
          <View style={styles.grid}>
            {otherTables.map((t) => (
              <View key={t.id} style={[shared.card, styles.miniCard]}>
                <Text style={styles.miniName}>T{t.table_number}</Text>
                <Text style={styles.miniStatus}>{t.status.toUpperCase()}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      <Modal
        visible={Boolean(detailTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setDetailTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            {detailTarget ? (
              <>
                <View style={styles.modalHeader}>
                  <View style={styles.modalTitleWrap}>
                    <Text style={styles.modalEyebrow}>
                      Table {detailTarget.table.table_number} · Active Session
                    </Text>
                    <Text style={styles.modalTitle} numberOfLines={1}>
                      Order #{formatOrderNumber(detailTarget.order.order_number)}
                    </Text>
                  </View>
                  <Text style={styles.modalStatus}>
                    {formatOrderStatusLabel(detailTarget.order.status)}
                  </Text>
                </View>

                {detailTarget.order.notes ? (
                  <Text style={styles.modalNote}>Note: {detailTarget.order.notes}</Text>
                ) : null}

                <ScrollView style={styles.modalItemsScroll}>
                  {(detailTarget.order.items || []).map((it) => (
                    <View key={it.id} style={styles.modalItemRow}>
                      <Text style={styles.modalItemName}>
                        {it.quantity}× {it.item_name}
                      </Text>
                      <Text style={[styles.modalItemPrice, shared.tabular]}>
                        {formatPaise(it.unit_price_paise * it.quantity)}
                      </Text>
                    </View>
                  ))}
                </ScrollView>

                <View style={styles.modalTotalRow}>
                  <Text style={styles.modalTotalLabel}>Order Total</Text>
                  <Text style={[styles.modalTotalVal, shared.tabular]}>
                    {formatPaise(detailTarget.order.total_amount_paise)}
                  </Text>
                </View>

                <View style={styles.modalActions}>
                  {detailTarget.order.status.toUpperCase() === 'READY' ? (
                    <Pressable
                      disabled={busyId === detailTarget.order.id}
                      onPress={() => {
                        const oid = detailTarget.order.id;
                        setDetailTarget(null);
                        void handleMarkServed(oid);
                      }}
                      style={({ pressed }) => [
                        styles.modalServedBtn,
                        pressed && shared.pressed,
                      ]}
                    >
                      <Text style={styles.modalServedText}>Mark Served</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      const targetTable = detailTarget.table;
                      setDetailTarget(null);
                      onOrderForTable(targetTable);
                    }}
                    style={({ pressed }) => [shared.primaryBtn, pressed && shared.pressed]}
                  >
                    <Text style={shared.primaryBtnText}>
                      Add Dishes to Table {detailTarget.table.table_number}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setDetailTarget(null)}
                    style={({ pressed }) => [styles.modalCloseBtn, pressed && shared.pressed]}
                  >
                    <Text style={styles.modalCloseText}>Close</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
    content: { padding: 16, gap: 20 },
    errorBox: {
      backgroundColor: colors.urgentBg,
      borderColor: colors.urgentBorder,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
    },
    errorText: { color: colors.urgent, fontSize: 13, fontWeight: '600' },
    section: { gap: 10 },
    sectionTitle: {
      fontSize: 13,
      fontWeight: '700',
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: colors.muted,
    },
    emptyCard: { paddingVertical: 18 },
    emptyText: { fontSize: 14, color: colors.muted, lineHeight: 20 },
    myTableCard: { gap: 12 },
    tableCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    orderBox: {
      backgroundColor: colors.bg,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
      gap: 8,
    },
    orderBoxReady: {
      backgroundColor: colors.successBg,
      borderColor: colors.success,
    },
    orderTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    orderNum: { fontSize: 14, fontWeight: '800', color: colors.ink, flex: 1, flexShrink: 1 },
    statusBadge: {
      backgroundColor: colors.chipBg,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    statusBadgeReady: { backgroundColor: colors.successBg },
    statusBadgeStarted: { backgroundColor: colors.warnBg },
    statusBadgeServed: { backgroundColor: colors.chipBg },
    statusBadgeText: { fontSize: 12, fontWeight: '700', color: colors.ink },
    orderItems: { gap: 2 },
    orderItemText: { fontSize: 13, color: colors.ink },
    orderBottom: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 2,
    },
    orderTotal: { fontSize: 14, fontWeight: '700', color: colors.ink },
    servedBtn: {
      minHeight: 38,
      paddingHorizontal: 14,
      borderRadius: 10,
      backgroundColor: colors.success,
      alignItems: 'center',
      justifyContent: 'center',
    },
    servedBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
    lockedCard: { opacity: 0.72 },
    lockedBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: colors.chipBg,
    },
    lockedBadgeText: { fontSize: 12, fontWeight: '700', color: colors.muted },
    tableInfo: { flex: 1, gap: 3 },
    tableName: { fontSize: 17, fontWeight: '700', color: colors.ink },
    tableMeta: { fontSize: 13, color: colors.muted },
    rowActions: { flexDirection: 'row', gap: 8 },
    smallBtn: {
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
    },
    claimBtn: { backgroundColor: colors.primary },
    claimBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
    orderBtn: { backgroundColor: colors.primary },
    orderBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
    releaseBtn: {
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.border,
    },
    releaseBtnText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    miniCard: {
      width: '31%',
      padding: 12,
      alignItems: 'center',
      gap: 2,
    },
    miniName: { fontSize: 15, fontWeight: '700', color: colors.ink },
    miniStatus: { fontSize: 11, fontWeight: '600', color: colors.muted },
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(9, 10, 13, 0.62)',
      justifyContent: 'flex-end',
    },
    modalCard: {
      backgroundColor: colors.card,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: colors.border,
      padding: 20,
      gap: 12,
      maxHeight: '80%',
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    modalTitleWrap: { flex: 1, flexShrink: 1 },
    modalEyebrow: { fontSize: 12, fontWeight: '700', color: colors.accent },
    modalTitle: { fontSize: 20, fontWeight: '700', color: colors.ink },
    modalStatus: { fontSize: 13, fontWeight: '700', color: colors.primary },
    modalNote: { fontSize: 13, color: colors.warn, fontWeight: '600' },
    modalItemsScroll: { maxHeight: 240 },
    modalItemRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    modalItemName: { fontSize: 15, color: colors.ink, flex: 1 },
    modalItemPrice: { fontSize: 14, fontWeight: '600', color: colors.ink },
    modalTotalRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingTop: 4,
    },
    modalTotalLabel: { fontSize: 15, fontWeight: '700', color: colors.ink },
    modalTotalVal: { fontSize: 17, fontWeight: '700', color: colors.ink },
    modalActions: { gap: 8, marginTop: 4 },
    modalServedBtn: {
      minHeight: 46,
      borderRadius: 12,
      backgroundColor: colors.success,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modalServedText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
    modalCloseBtn: {
      minHeight: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modalCloseText: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  });
