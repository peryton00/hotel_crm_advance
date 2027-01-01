import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  AuthSession,
  clearSession,
  deletePushToken,
  getSavedSession,
  listServiceRequests,
  RestaurantTable,
  setDutyStatus,
  setSessionExpiredHandler,
  subscribeToEvents,
  updateSessionUser,
  verifySession,
} from './src/api';
import { DynauraToast, DynauraToastData } from './src/components/DynauraToast';
import {
  configureAndRegisterPush,
  showLocalWaiterNotification,
  startAttentionVibration,
  stopAttentionVibration,
  triggerHaptic,
} from './src/push';
import { AccountScreen } from './src/screens/AccountScreen';
import { AlertsScreen } from './src/screens/AlertsScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { OrderScreen } from './src/screens/OrderScreen';
import { TablesScreen } from './src/screens/TablesScreen';
import { ThemeColors, ThemeProvider, useTheme } from './src/theme';

type TabKey = 'alerts' | 'tables' | 'order';

export default function App() {
  return (
    <ThemeProvider>
      <WaiterAppShell />
    </ThemeProvider>
  );
}

function WaiterAppShell() {
  const { isDark, colors, shared } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('alerts');
  const [showAccount, setShowAccount] = useState(false);
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [pendingAlertCount, setPendingAlertCount] = useState(0);
  const [selectedOrderTableId, setSelectedOrderTableId] = useState<string | null>(null);
  const [dutyBusy, setDutyBusy] = useState(false);
  const [liveBanner, setLiveBanner] = useState<
    (DynauraToastData & { targetTab: TabKey }) | null
  >(null);
  const seenAlertIdsRef = useRef<Set<string> | null>(null);
  const screenFade = useRef(new Animated.Value(1)).current;
  const screenSlide = useRef(new Animated.Value(0)).current;
  const badgeScale = useRef(new Animated.Value(1)).current;

  const isOnDuty = session?.user.is_on_duty ?? true;

  const pushDynamicBanner = useCallback(
    (title: string, body: string, tone: 'ready' | 'urgent' | 'info', targetTab: TabKey) => {
      const type =
        tone === 'ready' ? 'success' : tone === 'urgent' ? 'warning' : 'info';
      setLiveBanner({
        id: Date.now(),
        title,
        body,
        type,
        actionLabel: 'View',
        targetTab,
      });
    },
    []
  );

  useEffect(() => {
    screenFade.setValue(0.86);
    screenSlide.setValue(6);
    Animated.parallel([
      Animated.timing(screenFade, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(screenSlide, {
        toValue: 0,
        duration: 170,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [activeTab, showAccount, screenFade, screenSlide]);

  useEffect(() => {
    if (activeAlertCount <= 0) {
      badgeScale.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(badgeScale, {
          toValue: 1.15,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(badgeScale, {
          toValue: 1,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [activeAlertCount, badgeScale]);

  const notifyServiceRequest = useCallback(
    (sr: {
      id?: string;
      request_type?: string;
      table_number?: string | null;
      note?: string | null;
    }) => {
      if (!isOnDuty) return;
      if (sr.id) {
        if (!seenAlertIdsRef.current) seenAlertIdsRef.current = new Set();
        if (seenAlertIdsRef.current.has(sr.id)) return;
        seenAlertIdsRef.current.add(sr.id);
      }
      const reqType = String(sr.request_type || 'CUSTOM');
      const tableLabel = sr.table_number ? `Table ${sr.table_number}` : 'Floor Table';
      const title =
        reqType === 'ORDER_READY'
          ? `Order Ready · ${tableLabel}`
          : reqType === 'BILL'
          ? `Bill Requested · ${tableLabel}`
          : `${reqType.replace(/_/g, ' ')} · ${tableLabel}`;
      const body =
        typeof sr.note === 'string' && sr.note.trim()
          ? sr.note.trim()
          : `${tableLabel} needs your attention`;
      triggerHaptic('warning');
      pushDynamicBanner(title, body, reqType === 'ORDER_READY' ? 'ready' : 'urgent', 'alerts');
      void showLocalWaiterNotification(title, body, { tab: 'alerts' });
    },
    [isOnDuty, pushDynamicBanner]
  );

  const syncPendingAlerts = useCallback(async () => {
    if (!session) return;
    try {
      const items = await listServiceRequests('ACTIVE');
      setActiveAlertCount(items.length);
      setPendingAlertCount(items.filter((a) => a.status === 'PENDING').length);
      if (seenAlertIdsRef.current === null) {
        seenAlertIdsRef.current = new Set(items.map((a) => a.id));
      } else {
        for (const item of items) {
          if (item.status === 'PENDING' && !seenAlertIdsRef.current.has(item.id)) {
            notifyServiceRequest(item);
          }
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [session, notifyServiceRequest]);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      stopAttentionVibration();
      seenAlertIdsRef.current = null;
      setSession(null);
      setShowAccount(false);
      setActiveTab('alerts');
      setSessionNotice('Your session has expired. Please sign in again.');
    });
    void getSavedSession().then((saved) => {
      setSession(saved);
      if (saved) {
        void configureAndRegisterPush().catch(() => undefined);
        void verifySession().catch(() => undefined);
      }
      setBooting(false);
    });
    return () => {
      setSessionExpiredHandler(null);
      stopAttentionVibration();
    };
  }, []);

  useEffect(() => {
    if (!session || !isOnDuty || pendingAlertCount <= 0) {
      stopAttentionVibration();
      return;
    }
    startAttentionVibration();
    return () => {
      stopAttentionVibration();
    };
  }, [session, isOnDuty, pendingAlertCount]);

  useEffect(() => {
    if (!session) return;
    void syncPendingAlerts();
    const unsub = subscribeToEvents((evt) => {
      const eventName = String(evt.event || '');
      if (eventName === 'SERVICE_REQUEST_CREATED') {
        const sr = (evt.service_request || {}) as Record<string, unknown>;
        const assigned = sr.assigned_waiter_id ? String(sr.assigned_waiter_id) : null;
        if (!assigned || assigned === session.user.id) {
          notifyServiceRequest({
            id: sr.id ? String(sr.id) : undefined,
            request_type: sr.request_type ? String(sr.request_type) : undefined,
            table_number: sr.table_number ? String(sr.table_number) : null,
            note: typeof sr.note === 'string' ? sr.note : null,
          });
        }
        void syncPendingAlerts();
      } else if (eventName === 'SERVICE_REQUEST_UPDATED') {
        void syncPendingAlerts();
      } else if (eventName === 'ORDER_STATUS_CHANGED') {
        const status = String(evt.status || '').toUpperCase();
        const payStatus = String(evt.payment_status || '').toUpperCase();
        const assigned = evt.assigned_waiter_id ? String(evt.assigned_waiter_id) : null;
        if (payStatus === 'PAID' || status === 'COMPLETED') {
          void syncPendingAlerts();
          if (!isOnDuty) return;
          if (assigned && assigned === session.user.id) {
            const tableLabel = evt.table_number ? `Table ${evt.table_number}` : 'Table';
            const title = `Payment Settled · ${tableLabel}`;
            const body = `${tableLabel} bill paid — table is now free`;
            triggerHaptic('success');
            pushDynamicBanner(title, body, 'info', 'tables');
            void showLocalWaiterNotification(title, body, { tab: 'tables' });
          }
          return;
        }
        if (!isOnDuty) return;
        if (status === 'READY' && (!assigned || assigned === session.user.id)) {
          const tableLabel = evt.table_number ? `Table ${evt.table_number}` : 'Kitchen Order';
          const title = `Order Ready · ${tableLabel}`;
          const body = 'Kitchen marked order ready for pickup';
          triggerHaptic('success');
          pushDynamicBanner(title, body, 'ready', 'tables');
          void showLocalWaiterNotification(title, body, { tab: 'tables' });
        }
      } else if (eventName === 'ORDER_CREATED') {
        if (!isOnDuty) return;
        const ord = (evt.order || evt) as Record<string, unknown>;
        const assigned = ord.assigned_waiter_id ? String(ord.assigned_waiter_id) : null;
        const isTableOrder = Boolean(ord.table_id) || String(ord.order_type || '').toUpperCase() === 'DINE_IN';
        if (assigned === session.user.id || (!assigned && isTableOrder)) {
          const ordNum = String(ord.order_number || '').slice(0, 10);
          const tableLabel = ord.table_number ? `Table ${ord.table_number}` : 'New Table Order';
          const title = assigned === session.user.id ? `New Order · ${tableLabel}` : `Unclaimed Order · ${tableLabel}`;
          const body = assigned === session.user.id ? `Order #${ordNum} arrived` : `Order #${ordNum} ready to claim`;
          triggerHaptic('tap');
          pushDynamicBanner(title, body, 'info', 'tables');
          void showLocalWaiterNotification(title, body, { tab: 'tables' });
        }
      } else if (eventName === 'TABLE_WAITER_ASSIGNED') {
        if (!isOnDuty) return;
        const assigned = evt.assigned_waiter_id ? String(evt.assigned_waiter_id) : null;
        if (assigned === session.user.id) {
          const tableLabel = evt.table_number ? `Table ${evt.table_number}` : 'Table';
          const title = `Assigned · ${tableLabel}`;
          const body = 'You are now assigned to handle this table';
          triggerHaptic('success');
          pushDynamicBanner(title, body, 'info', 'tables');
          void showLocalWaiterNotification(title, body, { tab: 'tables' });
        }
      }
    });
    const poll = setInterval(() => void syncPendingAlerts(), 6000);
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void verifySession().catch(() => undefined);
        void syncPendingAlerts();
      }
    });
    return () => {
      unsub();
      clearInterval(poll);
      appSub.remove();
    };
  }, [session, isOnDuty, syncPendingAlerts, notifyServiceRequest, pushDynamicBanner]);

  async function handleLogout() {
    seenAlertIdsRef.current = null;
    stopAttentionVibration();
    await deletePushToken().catch(() => undefined);
    await clearSession();
    setSession(null);
    setShowAccount(false);
    setActiveTab('alerts');
  }

  async function handleToggleDuty() {
    if (!session || dutyBusy) return;
    const nextDuty = !(session.user.is_on_duty ?? true);
    triggerHaptic('tap');
    setDutyBusy(true);
    try {
      const res = await setDutyStatus(nextDuty);
      const updated = await updateSessionUser({ is_on_duty: res.is_on_duty });
      setSession((prev) =>
        updated ?? (prev ? { ...prev, user: { ...prev.user, is_on_duty: res.is_on_duty } } : prev)
      );
      triggerHaptic('success');
    } catch (err) {
      triggerHaptic('error');
      const msg = err instanceof Error ? err.message : 'Failed to update duty status';
      if (!nextDuty) {
        Alert.alert('Cannot Go Off Duty', msg);
      }
    } finally {
      setDutyBusy(false);
    }
  }

  async function handleUserPatch(patch: Partial<AuthSession['user']>) {
    const updated = await updateSessionUser(patch);
    setSession((prev) =>
      updated ?? (prev ? { ...prev, user: { ...prev.user, ...patch } } : prev)
    );
  }

  function handleOrderForTable(table: RestaurantTable) {
    setSelectedOrderTableId(table.id);
    setShowAccount(false);
    setActiveTab('order');
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        {booting ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.ink} />
          </View>
        ) : !session ? (
          <LoginScreen
            notice={sessionNotice}
            onSuccess={(next) => {
              setSessionNotice(null);
              setSession(next);
            }}
          />
        ) : (
          <View style={styles.shell}>
            <View style={styles.topBar}>
              <View>
                <Text style={styles.staffName}>
                  {showAccount ? 'Staff Account' : session.user.name}
                </Text>
                <Text style={styles.staffRole}>
                  {showAccount ? session.user.name : session.user.role}
                </Text>
              </View>
              <View style={styles.topActions}>
                <Pressable
                  disabled={dutyBusy}
                  onPress={() => void handleToggleDuty()}
                  style={({ pressed }) => [
                    styles.dutyPill,
                    (session.user.is_on_duty ?? true)
                      ? styles.dutyPillOn
                      : styles.dutyPillOff,
                    pressed && shared.pressed,
                    dutyBusy && { opacity: 0.6 },
                  ]}
                >
                  <View
                    style={[
                      styles.dutyDot,
                      {
                        backgroundColor:
                          (session.user.is_on_duty ?? true) ? colors.success : colors.muted,
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.dutyText,
                      {
                        color:
                          (session.user.is_on_duty ?? true) ? colors.success : colors.muted,
                      },
                    ]}
                  >
                    {(session.user.is_on_duty ?? true) ? 'On Duty' : 'Off Duty'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    triggerHaptic('tap');
                    setShowAccount((v) => !v);
                  }}
                  accessibilityLabel={showAccount ? 'Close account' : 'Open account'}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    showAccount && {
                      backgroundColor: colors.primary,
                      borderColor: colors.primary,
                    },
                    pressed && shared.pressed,
                  ]}
                >
                  <Ionicons
                    name={showAccount ? 'close' : 'person-circle-outline'}
                    size={21}
                    color={showAccount ? '#FFFFFF' : colors.ink}
                  />
                </Pressable>
              </View>
            </View>

            <DynauraToast
              toast={liveBanner}
              topOffset={10}
              durationMs={4000}
              onAction={() => {
                if (!liveBanner) return;
                triggerHaptic('tap');
                setShowAccount(false);
                setActiveTab(liveBanner.targetTab);
                setLiveBanner(null);
              }}
              onDismiss={() => setLiveBanner(null)}
            />

            <Animated.View
              style={[
                styles.body,
                {
                  opacity: screenFade,
                  transform: [{ translateY: screenSlide }],
                },
              ]}
            >
              {showAccount ? (
                <AccountScreen
                  user={session.user}
                  onUserChange={(patch) => void handleUserPatch(patch)}
                  onSignOut={handleLogout}
                />
              ) : activeTab === 'alerts' ? (
                <AlertsScreen
                  onActiveCountChange={setActiveAlertCount}
                  onPendingCountChange={setPendingAlertCount}
                />
              ) : activeTab === 'tables' ? (
                <TablesScreen
                  user={session.user}
                  onOrderForTable={handleOrderForTable}
                  onOrderServed={() => void syncPendingAlerts()}
                />
              ) : (
                <OrderScreen user={session.user} preselectedTableId={selectedOrderTableId} />
              )}
            </Animated.View>

            <View style={styles.tabBar}>
              <Pressable
                onPress={() => {
                  triggerHaptic('tap');
                  setShowAccount(false);
                  setActiveTab('alerts');
                }}
                style={({ pressed }) => [
                  styles.tabItem,
                  !showAccount && activeTab === 'alerts' && styles.tabItemActive,
                  pressed && shared.pressed,
                ]}
              >
                <View style={styles.tabIconWrap}>
                  <Ionicons
                    name={
                      !showAccount && activeTab === 'alerts'
                        ? 'notifications'
                        : 'notifications-outline'
                    }
                    size={19}
                    color={!showAccount && activeTab === 'alerts' ? '#FFFFFF' : colors.muted}
                  />
                  {activeAlertCount > 0 ? (
                    <Animated.View style={[styles.badge, { transform: [{ scale: badgeScale }] }]}>
                      <Text style={[styles.badgeText, shared.tabular]}>
                        {activeAlertCount}
                      </Text>
                    </Animated.View>
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.tabText,
                    !showAccount && activeTab === 'alerts' && styles.tabTextActive,
                  ]}
                >
                  Alerts
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  triggerHaptic('tap');
                  setShowAccount(false);
                  setActiveTab('tables');
                }}
                style={({ pressed }) => [
                  styles.tabItem,
                  !showAccount && activeTab === 'tables' && styles.tabItemActive,
                  pressed && shared.pressed,
                ]}
              >
                <Ionicons
                  name={!showAccount && activeTab === 'tables' ? 'grid' : 'grid-outline'}
                  size={19}
                  color={!showAccount && activeTab === 'tables' ? '#FFFFFF' : colors.muted}
                />
                <Text
                  style={[
                    styles.tabText,
                    !showAccount && activeTab === 'tables' && styles.tabTextActive,
                  ]}
                >
                  My Tables
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  triggerHaptic('tap');
                  setShowAccount(false);
                  setActiveTab('order');
                }}
                style={({ pressed }) => [
                  styles.tabItem,
                  !showAccount && activeTab === 'order' && styles.tabItemActive,
                  pressed && shared.pressed,
                ]}
              >
                <Ionicons
                  name={
                    !showAccount && activeTab === 'order'
                      ? 'restaurant'
                      : 'restaurant-outline'
                  }
                  size={19}
                  color={!showAccount && activeTab === 'order' ? '#FFFFFF' : colors.muted}
                />
                <Text
                  style={[
                    styles.tabText,
                    !showAccount && activeTab === 'order' && styles.tabTextActive,
                  ]}
                >
                  Order
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.card },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
    shell: { flex: 1, backgroundColor: colors.bg },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: colors.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    staffName: { fontSize: 16, fontWeight: '700', color: colors.ink },
    staffRole: { fontSize: 12, fontWeight: '700', color: colors.primary },
    topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    dutyPill: {
      minHeight: 38,
      paddingHorizontal: 10,
      borderRadius: 20,
      borderWidth: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    dutyPillOn: { backgroundColor: colors.successBg, borderColor: colors.success },
    dutyPillOff: { backgroundColor: colors.chipBg, borderColor: colors.border },
    dutyDot: { width: 8, height: 8, borderRadius: 4 },
    dutyText: { fontSize: 12, fontWeight: '700' },
    iconBtn: {
      width: 38,
      height: 38,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    body: { flex: 1 },
    liveBanner: {
      marginHorizontal: 12,
      marginTop: 8,
      marginBottom: 2,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      shadowColor: '#000',
      shadowOpacity: 0.14,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 4,
    },
    liveBannerReady: { backgroundColor: colors.success },
    liveBannerUrgent: { backgroundColor: colors.urgent },
    liveBannerIcon: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: 'rgba(255,255,255,0.2)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    liveBannerTextWrap: { flex: 1 },
    liveBannerTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
    liveBannerBody: { color: 'rgba(255,255,255,0.9)', fontSize: 12, fontWeight: '500', marginTop: 1 },
    tabBar: {
      flexDirection: 'row',
      backgroundColor: colors.card,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingHorizontal: 8,
      paddingVertical: 6,
      gap: 6,
    },
    tabItem: {
      flex: 1,
      minHeight: 52,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    tabItemActive: { backgroundColor: colors.primary },
    tabIconWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
    tabText: { fontSize: 11, fontWeight: '700', color: colors.muted },
    tabTextActive: { color: '#FFFFFF' },
    badge: {
      position: 'absolute',
      top: -4,
      right: -14,
      backgroundColor: colors.accent,
      borderRadius: 9,
      minWidth: 18,
      height: 18,
      paddingHorizontal: 5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { color: '#121212', fontSize: 10, fontWeight: '800' },
  });
