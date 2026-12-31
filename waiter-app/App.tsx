import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  AuthSession,
  clearSession,
  deletePushToken,
  getSavedSession,
  RestaurantTable,
  setDutyStatus,
  updateSessionUser,
} from './src/api';
import { configureAndRegisterPush } from './src/push';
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
  const [activeTab, setActiveTab] = useState<TabKey>('alerts');
  const [showAccount, setShowAccount] = useState(false);
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [selectedOrderTableId, setSelectedOrderTableId] = useState<string | null>(null);
  const [dutyBusy, setDutyBusy] = useState(false);

  useEffect(() => {
    void getSavedSession().then((saved) => {
      setSession(saved);
      if (saved) {
        void configureAndRegisterPush().catch(() => undefined);
      }
      setBooting(false);
    });
  }, []);

  async function handleLogout() {
    await deletePushToken().catch(() => undefined);
    await clearSession();
    setSession(null);
    setShowAccount(false);
    setActiveTab('alerts');
  }

  async function handleToggleDuty() {
    if (!session || dutyBusy) return;
    const nextDuty = !(session.user.is_on_duty ?? true);
    setDutyBusy(true);
    try {
      const res = await setDutyStatus(nextDuty);
      const updated = await updateSessionUser({ is_on_duty: res.is_on_duty });
      setSession((prev) =>
        updated ?? (prev ? { ...prev, user: { ...prev.user, is_on_duty: res.is_on_duty } } : prev)
      );
    } catch {
      // Keep current duty state if request fails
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
          <LoginScreen onSuccess={(next) => setSession(next)} />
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
                  onPress={() => setShowAccount((v) => !v)}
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

            <View style={styles.body}>
              {showAccount ? (
                <AccountScreen
                  user={session.user}
                  onUserChange={(patch) => void handleUserPatch(patch)}
                  onSignOut={handleLogout}
                />
              ) : activeTab === 'alerts' ? (
                <AlertsScreen onActiveCountChange={setActiveAlertCount} />
              ) : activeTab === 'tables' ? (
                <TablesScreen user={session.user} onOrderForTable={handleOrderForTable} />
              ) : (
                <OrderScreen user={session.user} preselectedTableId={selectedOrderTableId} />
              )}
            </View>

            <View style={styles.tabBar}>
              <Pressable
                onPress={() => {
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
                    <View style={styles.badge}>
                      <Text style={[styles.badgeText, shared.tabular]}>
                        {activeAlertCount}
                      </Text>
                    </View>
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
