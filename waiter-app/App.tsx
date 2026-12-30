import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AuthSession, clearSession, getSavedSession, RestaurantTable } from './src/api';
import { configureAndRegisterPush } from './src/push';
import { AlertsScreen } from './src/screens/AlertsScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { OrderScreen } from './src/screens/OrderScreen';
import { TablesScreen } from './src/screens/TablesScreen';
import { colors, shared } from './src/theme';

type TabKey = 'alerts' | 'tables' | 'order';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('alerts');
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [selectedOrderTableId, setSelectedOrderTableId] = useState<string | null>(null);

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
    await clearSession();
    setSession(null);
    setActiveTab('alerts');
  }

  function handleOrderForTable(table: RestaurantTable) {
    setSelectedOrderTableId(table.id);
    setActiveTab('order');
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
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
                <Text style={styles.staffName}>{session.user.name}</Text>
                <Text style={styles.staffRole}>{session.user.role}</Text>
              </View>
              <Pressable
                onPress={() => void handleLogout()}
                style={({ pressed }) => [styles.logoutBtn, pressed && shared.pressed]}
              >
                <Text style={styles.logoutText}>Sign Out</Text>
              </Pressable>
            </View>

            <View style={styles.body}>
              {activeTab === 'alerts' ? (
                <AlertsScreen onActiveCountChange={setActiveAlertCount} />
              ) : activeTab === 'tables' ? (
                <TablesScreen user={session.user} onOrderForTable={handleOrderForTable} />
              ) : (
                <OrderScreen preselectedTableId={selectedOrderTableId} />
              )}
            </View>

            <View style={styles.tabBar}>
              <Pressable
                onPress={() => setActiveTab('alerts')}
                style={({ pressed }) => [
                  styles.tabItem,
                  activeTab === 'alerts' && styles.tabItemActive,
                  pressed && shared.pressed,
                ]}
              >
                <View style={styles.tabLabelRow}>
                  <Text
                    style={[
                      styles.tabText,
                      activeTab === 'alerts' && styles.tabTextActive,
                    ]}
                  >
                    Alerts
                  </Text>
                  {activeAlertCount > 0 ? (
                    <View style={styles.badge}>
                      <Text style={[styles.badgeText, shared.tabular]}>
                        {activeAlertCount}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>

              <Pressable
                onPress={() => setActiveTab('tables')}
                style={({ pressed }) => [
                  styles.tabItem,
                  activeTab === 'tables' && styles.tabItemActive,
                  pressed && shared.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.tabText,
                    activeTab === 'tables' && styles.tabTextActive,
                  ]}
                >
                  My Tables
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setActiveTab('order')}
                style={({ pressed }) => [
                  styles.tabItem,
                  activeTab === 'order' && styles.tabItemActive,
                  pressed && shared.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.tabText,
                    activeTab === 'order' && styles.tabTextActive,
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

const styles = StyleSheet.create({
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
  staffRole: { fontSize: 12, fontWeight: '600', color: colors.muted },
  logoutBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: { fontSize: 13, fontWeight: '600', color: colors.ink },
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
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabItemActive: { backgroundColor: colors.primary },
  tabLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tabText: { fontSize: 14, fontWeight: '700', color: colors.muted },
  tabTextActive: { color: '#FFFFFF' },
  badge: {
    backgroundColor: colors.urgent,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
});
