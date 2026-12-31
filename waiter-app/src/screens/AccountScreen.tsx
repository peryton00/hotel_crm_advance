import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Ionicons } from '@expo/vector-icons';
import {
  changeMyPassword,
  getApiBaseUrl,
  getMySummary,
  listTables,
  releaseAllMyTables,
  setApiBaseUrl,
  setDutyStatus,
  StaffMeSummary,
  StaffPayrollEntry,
  StaffUser,
  updateMyProfile,
} from '../api';
import { configureAndRegisterPush } from '../push';
import { ThemeColors, useTheme } from '../theme';
import { DEFAULT_API_BASE_URL, formatLocalLanUrl, formatPaise } from '../utils';

interface AccountScreenProps {
  user: StaffUser;
  onUserChange: (patch: Partial<StaffUser>) => void;
  onSignOut: () => Promise<void>;
}

export function AccountScreen({ user, onUserChange, onSignOut }: AccountScreenProps) {
  const { isDark, colors, shared, toggleTheme } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [summary, setSummary] = useState<StaffMeSummary | null>(null);
  const [claimedTableIds, setClaimedTableIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Profile phone
  const [phone, setPhone] = useState(user.phone ?? '');
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneMsg, setPhoneMsg] = useState<string | null>(null);

  // Duty & handover
  const [dutyBusy, setDutyBusy] = useState(false);
  const [releasingAll, setReleasingAll] = useState(false);

  // Device & server
  const [pushStatus, setPushStatus] = useState<string>('Checking...');
  const [pushBusy, setPushBusy] = useState(false);
  const [serverMode, setServerMode] = useState<'cloud' | 'lan'>('cloud');
  const [lanIp, setLanIp] = useState('192.168.1.10');
  const [activeUrl, setActiveUrl] = useState(DEFAULT_API_BASE_URL);
  const [serverMsg, setServerMsg] = useState<string | null>(null);

  // Security
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const loadAccountData = useCallback(async () => {
    try {
      const [sum, tables] = await Promise.all([getMySummary(), listTables()]);
      setSummary(sum);
      setPhone(sum.profile.phone ?? '');
      onUserChange({
        phone: sum.profile.phone ?? undefined,
        shift: sum.profile.shift ?? undefined,
        assigned_section: sum.profile.assigned_section ?? undefined,
        login_id: sum.profile.login_id ?? undefined,
        is_on_duty: sum.profile.is_on_duty,
      });
      setClaimedTableIds(
        tables.filter((t) => t.assigned_waiter_id === user.id).map((t) => t.id)
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load account summary');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onUserChange, user.id]);

  const checkPushStatus = useCallback(async () => {
    if (!Device.isDevice) {
      setPushStatus('Simulator / Non-device');
      return;
    }
    try {
      const perms = await Notifications.getPermissionsAsync();
      setPushStatus(perms.status === 'granted' ? 'Enabled' : `Disabled (${perms.status})`);
    } catch {
      setPushStatus('Unknown');
    }
  }, []);

  useEffect(() => {
    void loadAccountData();
    void checkPushStatus();
    void getApiBaseUrl().then((url) => {
      setActiveUrl(url);
      if (url !== DEFAULT_API_BASE_URL) {
        setServerMode('lan');
        const host = url
          .replace(/^https?:\/\//i, '')
          .replace(/\/api\/v1$/, '')
          .replace(/:3000$/, '');
        if (host) setLanIp(host);
      }
    });
  }, [loadAccountData, checkPushStatus]);

  async function handleSavePhone() {
    setSavingPhone(true);
    setPhoneMsg(null);
    try {
      const trimmed = phone.trim();
      await updateMyProfile(trimmed);
      onUserChange({ phone: trimmed });
      setPhoneMsg('Phone saved');
    } catch (err) {
      setPhoneMsg(err instanceof Error ? err.message : 'Failed to save phone');
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleToggleDuty() {
    if (dutyBusy) return;
    const nextDuty = !(summary?.profile.is_on_duty ?? user.is_on_duty ?? true);
    setDutyBusy(true);
    try {
      const res = await setDutyStatus(nextDuty);
      onUserChange({ is_on_duty: res.is_on_duty });
      setSummary((prev) =>
        prev ? { ...prev, profile: { ...prev.profile, is_on_duty: res.is_on_duty } } : prev
      );
    } catch (err) {
      Alert.alert('Duty Status', err instanceof Error ? err.message : 'Could not update duty status');
    } finally {
      setDutyBusy(false);
    }
  }

  function confirmReleaseAllTables() {
    if (claimedTableIds.length === 0 || releasingAll) return;
    Alert.alert(
      'Release All My Tables',
      `Release ${claimedTableIds.length} claimed table${claimedTableIds.length === 1 ? '' : 's'} for shift handover?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Release All',
          style: 'destructive',
          onPress: () => void handleReleaseAllTables(),
        },
      ]
    );
  }

  async function handleReleaseAllTables() {
    setReleasingAll(true);
    try {
      const result = await releaseAllMyTables(claimedTableIds);
      await loadAccountData();
      if (result.failed > 0) {
        Alert.alert(
          'Partial Handover',
          `Released ${result.released} tables; ${result.failed} could not be released.`
        );
      }
    } catch (err) {
      Alert.alert('Handover Failed', err instanceof Error ? err.message : 'Could not release tables');
    } finally {
      setReleasingAll(false);
    }
  }

  async function handleReregisterPush() {
    setPushBusy(true);
    try {
      const token = await configureAndRegisterPush();
      await checkPushStatus();
      Alert.alert(
        'Push Notifications',
        token ? 'Device registered for floor alerts.' : 'Push permission not granted or running on simulator.'
      );
    } catch (err) {
      Alert.alert(
        'Push Registration Failed',
        err instanceof Error ? err.message : 'Could not register push notifications'
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function applyServerMode(mode: 'cloud' | 'lan', ip = lanIp) {
    setServerMode(mode);
    const nextUrl = mode === 'cloud' ? DEFAULT_API_BASE_URL : formatLocalLanUrl(ip);
    const saved = await setApiBaseUrl(nextUrl);
    setActiveUrl(saved);
    setServerMsg(`Saved: ${saved}`);
  }

  async function handleChangePassword() {
    if (!currentPassword) {
      setPasswordMsg({ text: 'Enter your current password / PIN.', ok: false });
      return;
    }
    if (newPassword.trim().length < 6) {
      setPasswordMsg({ text: 'New password must be at least 6 characters.', ok: false });
      return;
    }
    setSavingPassword(true);
    setPasswordMsg(null);
    try {
      await changeMyPassword(currentPassword, newPassword.trim());
      setCurrentPassword('');
      setNewPassword('');
      setPasswordMsg({ text: 'Password updated successfully.', ok: true });
    } catch (err) {
      setPasswordMsg({
        text: err instanceof Error ? err.message : 'Failed to update password.',
        ok: false,
      });
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  const profile = summary?.profile;
  const attendance = summary?.attendance;
  const performance = summary?.performance;
  const payroll = summary?.payroll_entries ?? [];
  const isOnDuty = profile?.is_on_duty ?? user.is_on_duty ?? true;
  const activeClaimedCount = Math.max(
    claimedTableIds.length,
    performance?.active_claimed_tables_count ?? 0
  );

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.ink} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadAccountData();
            }}
            tintColor={colors.ink}
          />
        }
      >
        {error ? (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={18} color={colors.urgent} />
            <Text style={styles.errorBannerText}>{error}</Text>
          </View>
        ) : null}

        {/* 1. Profile & Shift */}
        <View style={[shared.card, styles.sectionCard]}>
          <View style={styles.sectionHeader}>
            <Ionicons name="person-circle-outline" size={20} color={colors.primary} />
            <Text style={styles.sectionTitle}>Profile & Shift</Text>
          </View>

          <InfoRow label="Name" value={profile?.name ?? user.name} colors={colors} />
          <InfoRow label="Role" value={profile?.role ?? user.role} colors={colors} />
          <InfoRow
            label="Login ID"
            value={profile?.login_id ?? user.login_id ?? '—'}
            colors={colors}
          />
          <InfoRow
            label="Assigned Section"
            value={profile?.assigned_section ?? user.assigned_section ?? 'All Sections'}
            colors={colors}
          />
          <InfoRow
            label="Shift"
            value={profile?.shift ?? user.shift ?? '—'}
            colors={colors}
          />

          <View style={styles.phoneBlock}>
            <Text style={styles.fieldLabel}>Phone</Text>
            <View style={styles.inlineRow}>
              <TextInput
                style={[shared.input, styles.flexInput]}
                value={phone}
                onChangeText={setPhone}
                placeholder="Enter phone number"
                placeholderTextColor={colors.muted}
                keyboardType="phone-pad"
              />
              <Pressable
                disabled={savingPhone}
                onPress={() => void handleSavePhone()}
                style={({ pressed }) => [
                  styles.actionBtn,
                  pressed && shared.pressed,
                  savingPhone && styles.disabled,
                ]}
              >
                {savingPhone ? (
                  <ActivityIndicator size="small" color={colors.primaryText} />
                ) : (
                  <Text style={styles.actionBtnText}>Save</Text>
                )}
              </Pressable>
            </View>
            {phoneMsg ? <Text style={styles.helperText}>{phoneMsg}</Text> : null}
          </View>
        </View>

        {/* 2. Duty & Handover */}
        <View style={[shared.card, styles.sectionCard]}>
          <View style={styles.sectionHeader}>
            <Ionicons name="swap-horizontal-outline" size={20} color={colors.primary} />
            <Text style={styles.sectionTitle}>Duty & Handover</Text>
          </View>

          <View style={styles.rowBetween}>
            <View>
              <Text style={styles.rowLabel}>Shift Duty Status</Text>
              <Text style={styles.rowSub}>
                {isOnDuty ? 'Receiving floor alerts & table assignments' : 'Paused for break or off shift'}
              </Text>
            </View>
            <Pressable
              disabled={dutyBusy}
              onPress={() => void handleToggleDuty()}
              style={({ pressed }) => [
                styles.dutyPill,
                isOnDuty ? styles.dutyPillOn : styles.dutyPillOff,
                pressed && shared.pressed,
                dutyBusy && styles.disabled,
              ]}
            >
              <View
                style={[
                  styles.dutyDot,
                  { backgroundColor: isOnDuty ? colors.success : colors.muted },
                ]}
              />
              <Text
                style={[
                  styles.dutyText,
                  { color: isOnDuty ? colors.success : colors.muted },
                ]}
              >
                {isOnDuty ? 'On Duty' : 'Off Duty'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.divider} />

          <View style={styles.rowBetween}>
            <Text style={styles.rowLabel}>Active Claimed Tables</Text>
            <Text style={[styles.statHighlight, shared.tabular]}>{activeClaimedCount}</Text>
          </View>

          <Pressable
            disabled={claimedTableIds.length === 0 || releasingAll}
            onPress={confirmReleaseAllTables}
            style={({ pressed }) => [
              styles.secondaryBtn,
              claimedTableIds.length === 0 && styles.disabled,
              pressed && shared.pressed,
            ]}
          >
            {releasingAll ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <>
                <Ionicons name="hand-left-outline" size={18} color={colors.ink} />
                <Text style={styles.secondaryBtnText}>
                  Release All My Tables ({claimedTableIds.length})
                </Text>
              </>
            )}
          </Pressable>
        </View>

        {/* 3. My Performance & Attendance */}
        <View style={[shared.card, styles.sectionCard]}>
          <View style={styles.sectionHeader}>
            <Ionicons name="stats-chart-outline" size={20} color={colors.primary} />
            <Text style={styles.sectionTitle}>My Performance & Attendance</Text>
          </View>

          <View style={styles.statGrid}>
            <StatTile
              label="Tables Served"
              value={performance?.tables_served_count ?? 0}
              colors={colors}
              tabularStyle={shared.tabular}
            />
            <StatTile
              label="Orders Served"
              value={performance?.orders_served_count ?? 0}
              colors={colors}
              tabularStyle={shared.tabular}
            />
          </View>

          {attendance ? (
            <Text style={styles.cycleText}>
              Cycle: {attendance.cycle_start_date} – {attendance.cycle_end_date}
            </Text>
          ) : null}

          <View style={styles.attendanceGrid}>
            <StatTile
              label="Present"
              value={attendance?.present_days ?? 0}
              colors={colors}
              tabularStyle={shared.tabular}
              tone="success"
            />
            <StatTile
              label="Half-Day"
              value={attendance?.half_days ?? 0}
              colors={colors}
              tabularStyle={shared.tabular}
              tone="warn"
            />
            <StatTile
              label="Leave"
              value={attendance?.leave_days ?? 0}
              colors={colors}
              tabularStyle={shared.tabular}
            />
            <StatTile
              label="Absent"
              value={attendance?.absent_days ?? 0}
              colors={colors}
              tabularStyle={shared.tabular}
              tone="urgent"
            />
          </View>

          <View style={styles.divider} />
          <Text style={styles.subHeading}>Recent Payroll / Advances</Text>
          {payroll.length === 0 ? (
            <Text style={styles.emptyText}>No recent payroll or advance entries.</Text>
          ) : (
            payroll.map((entry) => (
              <PayrollRow key={entry.id} entry={entry} colors={colors} tabularStyle={shared.tabular} />
            ))
          )}
        </View>

        {/* 4. App & Device */}
        <View style={[shared.card, styles.sectionCard]}>
          <View style={styles.sectionHeader}>
            <Ionicons name="phone-portrait-outline" size={20} color={colors.primary} />
            <Text style={styles.sectionTitle}>App & Device</Text>
          </View>

          <View style={styles.rowBetween}>
            <View>
              <Text style={styles.rowLabel}>Appearance</Text>
              <Text style={styles.rowSub}>{isDark ? 'Dark Mode' : 'Light Mode'}</Text>
            </View>
            <Pressable
              onPress={toggleTheme}
              style={({ pressed }) => [styles.chipBtn, pressed && shared.pressed]}
            >
              <Ionicons
                name={isDark ? 'sunny-outline' : 'moon-outline'}
                size={16}
                color={colors.ink}
              />
              <Text style={styles.chipBtnText}>{isDark ? 'Light' : 'Dark'}</Text>
            </Pressable>
          </View>

          <View style={styles.divider} />

          <View style={styles.rowBetween}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.rowLabel}>Push Notifications</Text>
              <Text style={styles.rowSub}>{pushStatus}</Text>
            </View>
            <Pressable
              disabled={pushBusy}
              onPress={() => void handleReregisterPush()}
              style={({ pressed }) => [
                styles.chipBtn,
                pressed && shared.pressed,
                pushBusy && styles.disabled,
              ]}
            >
              {pushBusy ? (
                <ActivityIndicator size="small" color={colors.ink} />
              ) : (
                <>
                  <Ionicons name="notifications-outline" size={16} color={colors.ink} />
                  <Text style={styles.chipBtnText}>Re-register</Text>
                </>
              )}
            </Pressable>
          </View>

          <View style={styles.divider} />

          <Text style={styles.rowLabel}>Server Connection</Text>
          <View style={styles.modeRow}>
            <Pressable
              onPress={() => void applyServerMode('cloud')}
              style={({ pressed }) => [
                styles.modeChip,
                serverMode === 'cloud' && styles.modeChipActive,
                pressed && shared.pressed,
              ]}
            >
              <Text
                style={[
                  styles.modeChipText,
                  serverMode === 'cloud' && styles.modeChipTextActive,
                ]}
              >
                Cloud API
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void applyServerMode('lan')}
              style={({ pressed }) => [
                styles.modeChip,
                serverMode === 'lan' && styles.modeChipActive,
                pressed && shared.pressed,
              ]}
            >
              <Text
                style={[
                  styles.modeChipText,
                  serverMode === 'lan' && styles.modeChipTextActive,
                ]}
              >
                Local LAN Till
              </Text>
            </Pressable>
          </View>

          {serverMode === 'lan' ? (
            <View style={styles.inlineRow}>
              <TextInput
                style={[shared.input, styles.flexInput]}
                value={lanIp}
                onChangeText={setLanIp}
                placeholder="192.168.1.10"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="numbers-and-punctuation"
              />
              <Pressable
                onPress={() => void applyServerMode('lan', lanIp)}
                style={({ pressed }) => [styles.actionBtn, pressed && shared.pressed]}
              >
                <Text style={styles.actionBtnText}>Save</Text>
              </Pressable>
            </View>
          ) : null}
          <Text style={styles.helperText}>{serverMsg ?? activeUrl}</Text>
        </View>

        {/* 5. Security & Session */}
        <View style={[shared.card, styles.sectionCard]}>
          <View style={styles.sectionHeader}>
            <Ionicons name="shield-checkmark-outline" size={20} color={colors.primary} />
            <Text style={styles.sectionTitle}>Security & Session</Text>
          </View>

          <Text style={styles.fieldLabel}>Current Password / PIN</Text>
          <TextInput
            style={shared.input}
            value={currentPassword}
            onChangeText={setCurrentPassword}
            placeholder="Enter current password"
            placeholderTextColor={colors.muted}
            secureTextEntry={!showPasswords}
            autoCapitalize="none"
          />

          <Text style={[styles.fieldLabel, { marginTop: 10 }]}>New Password / PIN (min 6 chars)</Text>
          <TextInput
            style={shared.input}
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder="Enter new password"
            placeholderTextColor={colors.muted}
            secureTextEntry={!showPasswords}
            autoCapitalize="none"
          />

          <Pressable
            onPress={() => setShowPasswords((v) => !v)}
            style={({ pressed }) => [styles.showPassRow, pressed && shared.pressed]}
          >
            <Ionicons
              name={showPasswords ? 'eye-off-outline' : 'eye-outline'}
              size={18}
              color={colors.muted}
            />
            <Text style={styles.rowSub}>{showPasswords ? 'Hide passwords' : 'Show passwords'}</Text>
          </Pressable>

          {passwordMsg ? (
            <Text
              style={[
                styles.helperText,
                { color: passwordMsg.ok ? colors.success : colors.urgent },
              ]}
            >
              {passwordMsg.text}
            </Text>
          ) : null}

          <Pressable
            disabled={savingPassword}
            onPress={() => void handleChangePassword()}
            style={({ pressed }) => [
              shared.primaryBtn,
              { marginTop: 12 },
              pressed && shared.pressed,
              savingPassword && styles.disabled,
            ]}
          >
            {savingPassword ? (
              <ActivityIndicator color={colors.primaryText} />
            ) : (
              <Text style={shared.primaryBtnText}>Update Password / PIN</Text>
            )}
          </Pressable>

          <View style={styles.divider} />

          <Pressable
            disabled={signingOut}
            onPress={() => void handleSignOut()}
            style={({ pressed }) => [
              styles.signOutBtn,
              pressed && shared.pressed,
              signingOut && styles.disabled,
            ]}
          >
            {signingOut ? (
              <ActivityIndicator size="small" color={colors.urgent} />
            ) : (
              <>
                <Ionicons name="log-out-outline" size={18} color={colors.urgent} />
                <Text style={styles.signOutText}>Sign Out</Text>
              </>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function InfoRow({
  label,
  value,
  colors,
}: {
  label: string;
  value: string;
  colors: ThemeColors;
}) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 }}>
      <Text style={{ fontSize: 13, color: colors.muted }}>{label}</Text>
      <Text style={{ fontSize: 14, fontWeight: '600', color: colors.ink }}>{value}</Text>
    </View>
  );
}

function StatTile({
  label,
  value,
  colors,
  tabularStyle,
  tone,
}: {
  label: string;
  value: number;
  colors: ThemeColors;
  tabularStyle: object;
  tone?: 'success' | 'warn' | 'urgent';
}) {
  const valueColor =
    tone === 'success'
      ? colors.success
      : tone === 'warn'
        ? colors.warn
        : tone === 'urgent'
          ? colors.urgent
          : colors.ink;
  return (
    <View
      style={{
        flex: 1,
        minWidth: '45%',
        backgroundColor: colors.bg,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        padding: 10,
      }}
    >
      <Text style={[{ fontSize: 20, fontWeight: '800', color: valueColor }, tabularStyle]}>
        {value}
      </Text>
      <Text style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>{label}</Text>
    </View>
  );
}

function PayrollRow({
  entry,
  colors,
  tabularStyle,
}: {
  entry: StaffPayrollEntry;
  colors: ThemeColors;
  tabularStyle: object;
}) {
  const typeLabel = String(entry.entry_type ?? entry.type ?? 'ENTRY').replace(/_/g, ' ');
  const amountPaise =
    typeof entry.amount_paise === 'number'
      ? entry.amount_paise
      : typeof entry.amount === 'number'
        ? entry.amount
        : 0;
  const dateLabel = entry.entry_date ?? entry.date ?? entry.created_at?.slice(0, 10) ?? '';
  const note = entry.note ?? entry.notes;

  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
      }}
    >
      <View style={{ flex: 1, paddingRight: 8 }}>
        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.ink }}>{typeLabel}</Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          {dateLabel}
          {note ? ` · ${note}` : ''}
        </Text>
      </View>
      <Text style={[{ fontSize: 14, fontWeight: '700', color: colors.ink }, tabularStyle]}>
        {formatPaise(amountPaise)}
      </Text>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
    scroll: { padding: 14, gap: 14, paddingBottom: 32 },
    errorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.urgentBg,
      borderWidth: 1,
      borderColor: colors.urgentBorder,
      borderRadius: 12,
      padding: 12,
    },
    errorBannerText: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.urgent },
    sectionCard: { gap: 8 },
    sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
    sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
    phoneBlock: { marginTop: 6, gap: 6 },
    fieldLabel: { fontSize: 12, fontWeight: '700', color: colors.muted },
    inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    flexInput: { flex: 1 },
    actionBtn: {
      backgroundColor: colors.primary,
      borderRadius: 12,
      minHeight: 48,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actionBtnText: { color: colors.primaryText, fontSize: 14, fontWeight: '700' },
    helperText: { fontSize: 12, color: colors.muted, marginTop: 4 },
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    rowLabel: { fontSize: 14, fontWeight: '700', color: colors.ink },
    rowSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
    dutyPill: {
      minHeight: 38,
      paddingHorizontal: 12,
      borderRadius: 20,
      borderWidth: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    dutyPillOn: { backgroundColor: colors.successBg, borderColor: colors.success },
    dutyPillOff: { backgroundColor: colors.chipBg, borderColor: colors.border },
    dutyDot: { width: 8, height: 8, borderRadius: 4 },
    dutyText: { fontSize: 13, fontWeight: '700' },
    divider: { height: 1, backgroundColor: colors.border, marginVertical: 8 },
    statHighlight: { fontSize: 18, fontWeight: '800', color: colors.ink },
    secondaryBtn: {
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 6,
    },
    secondaryBtnText: { fontSize: 14, fontWeight: '700', color: colors.ink },
    statGrid: { flexDirection: 'row', gap: 10 },
    attendanceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    cycleText: { fontSize: 12, color: colors.muted, marginTop: 4 },
    subHeading: { fontSize: 13, fontWeight: '700', color: colors.ink },
    emptyText: { fontSize: 13, color: colors.muted, paddingVertical: 4 },
    chipBtn: {
      minHeight: 40,
      paddingHorizontal: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    chipBtnText: { fontSize: 13, fontWeight: '700', color: colors.ink },
    modeRow: { flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: 4 },
    modeChip: {
      flex: 1,
      minHeight: 44,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    modeChipText: { fontSize: 13, fontWeight: '700', color: colors.ink },
    modeChipTextActive: { color: '#FFFFFF' },
    showPassRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 6,
      alignSelf: 'flex-start',
    },
    signOutBtn: {
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.urgentBorder,
      backgroundColor: colors.urgentBg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    signOutText: { fontSize: 15, fontWeight: '700', color: colors.urgent },
    disabled: { opacity: 0.5 },
  });
