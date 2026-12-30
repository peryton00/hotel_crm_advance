import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  claimTable,
  listTables,
  releaseTable,
  RestaurantTable,
  StaffUser,
  subscribeToEvents,
} from '../api';
import { colors, shared } from '../theme';

interface TablesScreenProps {
  user: StaffUser;
  onOrderForTable: (table: RestaurantTable) => void;
}

export function TablesScreen({ user, onOrderForTable }: TablesScreenProps) {
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchTables = useCallback(async () => {
    try {
      const data = await listTables();
      setTables(data);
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
        evt.event === 'NEW_ORDER'
      ) {
        void fetchTables();
      }
    });
    return unsub;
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
      t.assigned_waiter_id !== user.id &&
      !t.assigned_waiter_id &&
      t.status.toUpperCase() === 'OCCUPIED'
  );
  const otherTables = tables.filter(
    (t) =>
      t.assigned_waiter_id !== user.id &&
      !( !t.assigned_waiter_id && t.status.toUpperCase() === 'OCCUPIED' )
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
            return (
              <View key={t.id} style={[shared.card, styles.tableCard]}>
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
                    <Text style={styles.releaseBtnText}>Release</Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>
          Unassigned Active Tables ({claimableTables.length})
        </Text>
        {claimableTables.length === 0 ? (
          <View style={[shared.card, styles.emptyCard]}>
            <Text style={styles.emptyText}>No unassigned occupied tables right now.</Text>
          </View>
        ) : (
          claimableTables.map((t) => {
            const busy = busyId === t.id;
            return (
              <View key={t.id} style={[shared.card, styles.tableCard]}>
                <View style={styles.tableInfo}>
                  <Text style={styles.tableName}>Table {t.table_number}</Text>
                  <Text style={styles.tableMeta}>
                    {t.section} · {t.capacity} seats · Needs waiter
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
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
  tableCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  tableInfo: { flex: 1, gap: 3 },
  tableName: { fontSize: 17, fontWeight: '700', color: colors.ink },
  tableMeta: { fontSize: 13, color: colors.muted },
  rowActions: { flexDirection: 'row', gap: 8 },
  smallBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  claimBtn: { backgroundColor: colors.primary },
  claimBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  orderBtn: { backgroundColor: colors.accent },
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
});
