import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  ackServiceRequest,
  doneServiceRequest,
  listServiceRequests,
  ServiceRequest,
  subscribeToEvents,
} from '../api';
import { ThemeColors, useTheme } from '../theme';
import { triggerHaptic } from '../push';
import { formatElapsed, getElapsedSeconds, isUrgentAlert } from '../utils';

interface AlertsScreenProps {
  onActiveCountChange?: (count: number) => void;
  onPendingCountChange?: (count: number) => void;
}

const REQUEST_LABELS: Record<string, string> = {
  ORDER_READY: 'Order Ready (Pickup)',
  CALL_WAITER: 'Call Waiter',
  WATER: 'Water Refill',
  CUTLERY: 'Cutlery / Napkins',
  BILL: 'Bill Requested',
  CUSTOM: 'Guest Request',
};

const REQUEST_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  ORDER_READY: 'checkmark-done-circle-outline',
  CALL_WAITER: 'notifications-outline',
  WATER: 'water-outline',
  CUTLERY: 'restaurant-outline',
  BILL: 'receipt-outline',
  CUSTOM: 'chatbubble-ellipses-outline',
};

export function AlertsScreen({ onActiveCountChange, onPendingCountChange }: AlertsScreenProps) {
  const { colors, shared } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [alerts, setAlerts] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.35,
          duration: 600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  const fetchAlerts = useCallback(async () => {
    try {
      const items = await listServiceRequests('ACTIVE');
      setAlerts(items);
      onActiveCountChange?.(items.length);
      onPendingCountChange?.(items.filter((a) => a.status === 'PENDING').length);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alerts');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onActiveCountChange, onPendingCountChange]);

  useEffect(() => {
    void fetchAlerts();
    const unsub = subscribeToEvents((evt) => {
      if (
        evt.event === 'SERVICE_REQUEST_CREATED' ||
        evt.event === 'SERVICE_REQUEST_UPDATED'
      ) {
        void fetchAlerts();
      }
    });
    const poll = setInterval(() => void fetchAlerts(), 8000);
    const ticker = setInterval(() => setNowMs(Date.now()), 1000);
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void fetchAlerts();
    });
    return () => {
      unsub();
      clearInterval(poll);
      clearInterval(ticker);
      appSub.remove();
    };
  }, [fetchAlerts]);

  useEffect(() => {
    if (loading) return;
    onActiveCountChange?.(alerts.length);
    onPendingCountChange?.(alerts.filter((a) => a.status === 'PENDING').length);
  }, [alerts, loading, onActiveCountChange, onPendingCountChange]);

  async function handleAck(item: ServiceRequest) {
    triggerHaptic('success');
    setBusyId(item.id);
    setAlerts((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, status: 'ACKNOWLEDGED' } : a))
    );
    try {
      await ackServiceRequest(item.id);
      await fetchAlerts();
    } catch (err) {
      triggerHaptic('error');
      setError(err instanceof Error ? err.message : 'Could not acknowledge');
      await fetchAlerts();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDone(item: ServiceRequest) {
    triggerHaptic('success');
    setBusyId(item.id);
    setAlerts((prev) => prev.filter((a) => a.id !== item.id));
    try {
      await doneServiceRequest(item.id);
      await fetchAlerts();
    } catch (err) {
      triggerHaptic('error');
      setError(err instanceof Error ? err.message : 'Could not complete');
      await fetchAlerts();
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

  return (
    <View style={styles.root}>
      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <FlatList
        data={alerts}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void fetchAlerts();
            }}
          />
        }
        ListEmptyComponent={
          <View style={[shared.card, styles.emptyCard]}>
            <Ionicons name="checkmark-circle-outline" size={36} color={colors.success} />
            <Text style={styles.emptyTitle}>All caught up</Text>
            <Text style={styles.emptySub}>
              New guest requests and kitchen pickup alerts will appear here immediately.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const elapsed = getElapsedSeconds(item.created_at, nowMs);
          const urgent = isUrgentAlert(item.created_at, nowMs);
          const isOrderReady = item.request_type === 'ORDER_READY';
          const isAcked = item.status === 'ACKNOWLEDGED';
          const busy = busyId === item.id;

          return (
            <View
              style={[
                shared.card,
                styles.alertCard,
                urgent && styles.alertCardUrgent,
                isOrderReady && !urgent && styles.alertCardReady,
              ]}
            >
              <View style={styles.cardTop}>
                <View style={styles.tableBadge}>
                  {item.status === 'PENDING' ? (
                    <Animated.View style={[styles.liveDot, { opacity: pulseAnim }]} />
                  ) : null}
                  <Text style={styles.tableBadgeText}>
                    Table {item.table_number || '—'}
                  </Text>
                </View>

                <View style={styles.timerRow}>
                  {urgent ? (
                    <View style={styles.urgentPill}>
                      <Text style={styles.urgentPillText}>URGENT</Text>
                    </View>
                  ) : null}
                  <Ionicons
                    name="time-outline"
                    size={15}
                    color={urgent ? colors.urgent : colors.muted}
                  />
                  <Text
                    style={[
                      styles.timerText,
                      shared.tabular,
                      urgent && { color: colors.urgent },
                    ]}
                  >
                    {formatElapsed(elapsed)}
                  </Text>
                </View>
              </View>

              <View style={styles.reqTitleRow}>
                <Ionicons
                  name={REQUEST_ICONS[item.request_type] || 'notifications-outline'}
                  size={20}
                  color={isOrderReady ? colors.success : colors.primary}
                />
                <Text style={styles.reqTitle}>
                  {REQUEST_LABELS[item.request_type] || item.request_type}
                </Text>
              </View>
              {item.note ? <Text style={styles.noteText}>{item.note}</Text> : null}

              <View style={styles.actions}>
                {!isAcked ? (
                  <Pressable
                    disabled={busy}
                    onPress={() => void handleAck(item)}
                    style={({ pressed }) => [
                      styles.actionBtn,
                      styles.ackBtn,
                      pressed && shared.pressed,
                    ]}
                  >
                    <Ionicons name="walk-outline" size={17} color="#121212" />
                    <Text style={styles.ackBtnText}>On My Way</Text>
                  </Pressable>
                ) : (
                  <View style={styles.ackedTag}>
                    <Ionicons name="walk-outline" size={16} color={colors.warn} />
                    <Text style={styles.ackedTagText}>On the way</Text>
                  </View>
                )}

                <Pressable
                  disabled={busy}
                  onPress={() => void handleDone(item)}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    styles.doneBtn,
                    pressed && shared.pressed,
                  ]}
                >
                  <Ionicons name="checkmark-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.doneBtnText}>Done</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
    list: { padding: 16, gap: 12, flexGrow: 1 },
    errorBanner: {
      backgroundColor: colors.urgentBg,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.urgentBorder,
    },
    errorText: { color: colors.urgent, fontSize: 13, fontWeight: '600' },
    emptyCard: { alignItems: 'center', paddingVertical: 32, gap: 8 },
    emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
    emptySub: { fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 20 },
    alertCard: { gap: 10 },
    alertCardUrgent: {
      borderColor: colors.urgent,
      backgroundColor: colors.urgentBg,
    },
    alertCardReady: {
      borderColor: colors.success,
      backgroundColor: colors.successBg,
    },
    cardTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    tableBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    liveDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
      backgroundColor: '#FDE047',
    },
    tableBadgeText: {
      color: colors.primaryText,
      fontSize: 14,
      fontWeight: '700',
    },
    timerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    urgentPill: {
      backgroundColor: colors.urgent,
      borderRadius: 6,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    urgentPillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
    timerText: { fontSize: 15, fontWeight: '700', color: colors.muted },
    reqTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    reqTitle: { fontSize: 18, fontWeight: '700', color: colors.ink, flex: 1 },
    noteText: { fontSize: 14, color: colors.ink, lineHeight: 20 },
    actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
    actionBtn: {
      flex: 1,
      minHeight: 46,
      borderRadius: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    ackBtn: { backgroundColor: colors.accent },
    ackBtnText: { color: '#121212', fontSize: 15, fontWeight: '700' },
    ackedTag: {
      flex: 1,
      minHeight: 46,
      borderRadius: 12,
      backgroundColor: colors.warnBg,
      borderWidth: 1,
      borderColor: colors.warn,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    ackedTagText: { color: colors.warn, fontSize: 14, fontWeight: '600' },
    doneBtn: { backgroundColor: colors.primary },
    doneBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  });
