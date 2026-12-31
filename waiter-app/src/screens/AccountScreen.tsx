import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import {
  changeMyPassword,
  getApiBaseUrl,
  getMySummary,
  listTables,
  releaseAllMyTables,
  setApiBaseUrl,
  setDutyStatus,
  StaffCalendarDay,
  StaffMeSummary,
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

type ActiveSheet = 'stats' | 'phone' | 'server' | 'password' | null;
type CalendarFilter = 'ALL' | 'PRESENT' | 'HALF_DAY' | 'LEAVE' | 'ABSENT' | 'SERVED';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FILTER_OPTIONS: Array<{ key: CalendarFilter; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'PRESENT', label: 'Present' },
  { key: 'HALF_DAY', label: 'Half' },
  { key: 'LEAVE', label: 'Leave' },
  { key: 'ABSENT', label: 'Absent' },
  { key: 'SERVED', label: 'Served > 0' },
];

function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonthKey(monthKey: string, delta: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthTitle(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1, 1);
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function todayDateKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export function AccountScreen({ user, onUserChange, onSignOut }: AccountScreenProps) {
  const { isDark, colors, shared, toggleTheme } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [summary, setSummary] = useState<StaffMeSummary | null>(null);
  const [claimedTableIds, setClaimedTableIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sheet, setSheet] = useState<ActiveSheet>(null);
  const [calendarMonth, setCalendarMonth] = useState(currentMonthKey);
  const [calendarFilter, setCalendarFilter] = useState<CalendarFilter>('ALL');
  const [selectedDate, setSelectedDate] = useState(todayDateKey);
  const [monthLoading, setMonthLoading] = useState(false);

  const [phone, setPhone] = useState(user.phone || '');
  const [savingPhone, setSavingPhone] = useState(false);

  const [dutyBusy, setDutyBusy] = useState(false);
  const [releasingAll, setReleasingAll] = useState(false);

  const [pushPerm, setPushPerm] = useState<'granted' | 'denied' | 'undetermined'>('undetermined');
  const [pushBusy, setPushBusy] = useState(false);

  const [serverMode, setServerMode] = useState<'cloud' | 'lan'>('cloud');
  const [lanIp, setLanIp] = useState('10.245.108.50');
  const [activeUrl, setActiveUrl] = useState(DEFAULT_API_BASE_URL);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAccountData = useCallback(
    async (targetMonth = calendarMonth) => {
      try {
        const [sum, tbls, url, perm] = await Promise.all([
          getMySummary(targetMonth).catch(() => null),
          listTables().catch(() => []),
          getApiBaseUrl(),
          Notifications.getPermissionsAsync().catch(() => ({ status: 'undetermined' as const })),
        ]);
        if (sum) {
          setSummary(sum);
          setPhone(sum.profile.phone || '');
          onUserChange({
            phone: sum.profile.phone ?? undefined,
            shift: sum.profile.shift ?? undefined,
            assigned_section: sum.profile.assigned_section ?? undefined,
            is_on_duty: sum.profile.is_on_duty,
          });
        }
        setClaimedTableIds(tbls.filter((t) => t.assigned_waiter_id === user.id).map((t) => t.id));
        setActiveUrl(url);
        if (url === DEFAULT_API_BASE_URL) {
          setServerMode('cloud');
        } else {
          setServerMode('lan');
          const host = url.replace(/^https?:\/\//i, '').replace(/\/api\/v1$/, '').replace(/:3000$/, '');
          if (host) setLanIp(host);
        }
        setPushPerm(perm.status);
      } finally {
        setLoading(false);
        setRefreshing(false);
        setMonthLoading(false);
      }
    },
    [calendarMonth, user.id, onUserChange]
  );

  useEffect(() => {
    void loadAccountData(calendarMonth);
  }, [loadAccountData, calendarMonth]);

  const daysByDate = useMemo(() => {
    const map = new Map<string, StaffCalendarDay>();
    for (const d of summary?.days || []) {
      map.set(d.date, d);
    }
    return map;
  }, [summary?.days]);

  const calendarCells = useMemo(() => {
    const [yStr, mStr] = calendarMonth.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const firstWeekday = new Date(year, monthIdx, 1).getDay();
    const totalDays = new Date(year, monthIdx + 1, 0).getDate();
    const cells: Array<{ key: string; dayNum: number | null; dateStr: string | null }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ key: `pad-${i}`, dayNum: null, dateStr: null });
    }
    for (let d = 1; d <= totalDays; d++) {
      const dateStr = `${calendarMonth}-${String(d).padStart(2, '0')}`;
      cells.push({ key: dateStr, dayNum: d, dateStr });
    }
    return cells;
  }, [calendarMonth]);

  function matchesCalendarFilter(day: StaffCalendarDay | undefined): boolean {
    if (calendarFilter === 'ALL') return true;
    if (calendarFilter === 'SERVED') return (day?.orders_served_count ?? 0) > 0;
    const st = (day?.attendance_status || '').toUpperCase();
    if (calendarFilter === 'LEAVE') return st === 'PAID_LEAVE' || st === 'LEAVE';
    return st === calendarFilter;
  }

  function handleChangeMonth(delta: number) {
    const next = shiftMonthKey(calendarMonth, delta);
    setCalendarMonth(next);
    setSelectedDate(`${next}-01`);
    setMonthLoading(true);
  }

  const profile = summary?.profile;
  const isOnDuty = profile?.is_on_duty ?? user.is_on_duty ?? true;
  const displayName = profile?.name || user.name;
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'ST';
  const activeCount = summary?.performance.active_claimed_tables_count ?? claimedTableIds.length;

  async function handleToggleDuty() {
    if (dutyBusy) return;
    if (isOnDuty && (activeCount > 0 || claimedTableIds.length > 0)) {
      const msg = `Release or complete your ${Math.max(activeCount, claimedTableIds.length)} claimed table(s) before going off duty.`;
      setFeedback({ type: 'err', text: msg });
      Alert.alert('Cannot Go Off Duty', msg);
      return;
    }
    setDutyBusy(true);
    setFeedback(null);
    try {
      const res = await setDutyStatus(!isOnDuty);
      onUserChange({ is_on_duty: res.is_on_duty });
      setSummary((prev) =>
        prev ? { ...prev, profile: { ...prev.profile, is_on_duty: res.is_on_duty } } : prev
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update duty';
      setFeedback({ type: 'err', text: msg });
      if (isOnDuty) {
        Alert.alert('Cannot Go Off Duty', msg);
      }
    } finally {
      setDutyBusy(false);
    }
  }

  function confirmReleaseAll() {
    if (claimedTableIds.length === 0 || releasingAll) return;
    Alert.alert(
      'Release All Claimed Tables',
      `Release ${claimedTableIds.length} claimed table(s) for shift handover?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Release All',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setReleasingAll(true);
              try {
                const { released, failed } = await releaseAllMyTables(claimedTableIds);
                setFeedback({
                  type: failed > 0 ? 'err' : 'ok',
                  text: `Released ${released} table(s)${failed > 0 ? `, ${failed} failed` : ''}.`,
                });
                await loadAccountData();
              } finally {
                setReleasingAll(false);
              }
            })();
          },
        },
      ]
    );
  }

  async function handleSavePhone() {
    if (!phone.trim() || savingPhone) return;
    setSavingPhone(true);
    setFeedback(null);
    try {
      await updateMyProfile(phone.trim());
      onUserChange({ phone: phone.trim() });
      setFeedback({ type: 'ok', text: 'Phone number updated.' });
      setSheet(null);
      await loadAccountData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not update phone' });
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleRegisterPush() {
    setPushBusy(true);
    setFeedback(null);
    try {
      const token = await configureAndRegisterPush();
      const perm = await Notifications.getPermissionsAsync();
      setPushPerm(perm.status);
      setFeedback({
        type: token ? 'ok' : 'err',
        text: token
          ? 'Push notifications registered.'
          : 'Permission denied or running on simulator.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Push setup failed' });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSaveServer(mode: 'cloud' | 'lan', ip = lanIp) {
    setServerMode(mode);
    const nextUrl = mode === 'cloud' ? DEFAULT_API_BASE_URL : formatLocalLanUrl(ip);
    const saved = await setApiBaseUrl(nextUrl);
    setActiveUrl(saved);
    setFeedback({ type: 'ok', text: `Server set to ${mode === 'cloud' ? 'Cloud' : ip}` });
    setSheet(null);
  }

  async function handleChangePassword() {
    if (!currentPassword || newPassword.trim().length < 6) {
      setFeedback({ type: 'err', text: 'Enter current password and a new password (6+ chars).' });
      return;
    }
    setChangingPwd(true);
    setFeedback(null);
    try {
      await changeMyPassword(currentPassword, newPassword.trim());
      setCurrentPassword('');
      setNewPassword('');
      setSheet(null);
      setFeedback({ type: 'ok', text: 'Password updated.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Password update failed' });
    } finally {
      setChangingPwd(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadAccountData();
          }}
        />
      }
    >
      {/* Waiter ID Card */}
      <View style={styles.idCard}>
        <View style={styles.idBanner}>
          <View style={styles.idBrandRow}>
            <Ionicons name="restaurant" size={14} color="#D4AF37" />
            <Text style={styles.idBrandText}>GURUKRIPA DHABA · STAFF ID</Text>
          </View>
          <View style={[styles.idStatusPill, isOnDuty ? styles.idStatusOn : styles.idStatusOff]}>
            <View
              style={[
                styles.idStatusDot,
                { backgroundColor: isOnDuty ? '#4ADE80' : '#9AA2AE' },
              ]}
            />
            <Text style={styles.idStatusText}>{isOnDuty ? 'ON DUTY' : 'OFF DUTY'}</Text>
          </View>
        </View>

        <View style={styles.idBody}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarInitials}>{initials}</Text>
          </View>
          <View style={styles.idIdentity}>
            <Text style={styles.idName} numberOfLines={1}>
              {displayName}
            </Text>
            <View style={styles.idMetaRow}>
              <View style={styles.roleTag}>
                <Text style={styles.roleTagText}>{profile?.role || user.role}</Text>
              </View>
              <Text style={styles.idLoginText}>
                ID: {profile?.login_id || user.login_id || '—'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.idFooter}>
          <View style={styles.idStatCol}>
            <Text style={styles.idStatLabel}>SECTION</Text>
            <Text style={styles.idStatVal} numberOfLines={1}>
              {profile?.assigned_section || user.assigned_section || 'Main Floor'}
            </Text>
          </View>
          <View style={styles.idDividerV} />
          <View style={styles.idStatCol}>
            <Text style={styles.idStatLabel}>SHIFT</Text>
            <Text style={styles.idStatVal} numberOfLines={1}>
              {profile?.shift || user.shift || 'General'}
            </Text>
          </View>
          <View style={styles.idDividerV} />
          <View style={styles.idStatCol}>
            <Text style={styles.idStatLabel}>SERVED</Text>
            <Text style={[styles.idStatVal, shared.tabular]}>
              {summary?.performance.tables_served_count ?? 0} tables
            </Text>
          </View>
        </View>
      </View>

      {feedback ? (
        <View
          style={[
            styles.feedbackBanner,
            feedback.type === 'ok' ? styles.feedbackOk : styles.feedbackErr,
          ]}
        >
          <Ionicons
            name={feedback.type === 'ok' ? 'checkmark-circle' : 'alert-circle'}
            size={18}
            color={feedback.type === 'ok' ? colors.success : colors.urgent}
          />
          <Text
            style={[
              styles.feedbackText,
              { color: feedback.type === 'ok' ? colors.success : colors.urgent },
            ]}
          >
            {feedback.text}
          </Text>
        </View>
      ) : null}

      {/* Shift & Floor Controls */}
      <Text style={styles.groupLabel}>SHIFT & TABLES</Text>
      <View style={styles.listGroup}>
        <View style={styles.listRow}>
          <View style={[styles.rowIcon, { backgroundColor: colors.successBg }]}>
            <Ionicons name="radio-button-on" size={18} color={colors.success} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>On Duty</Text>
            <Text style={styles.rowSub}>
              {isOnDuty ? 'Receiving push & floor alerts' : 'Alerts paused'}
            </Text>
          </View>
          <Switch
            value={isOnDuty}
            disabled={dutyBusy}
            onValueChange={() => void handleToggleDuty()}
            trackColor={{ false: colors.chipBg, true: colors.success }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={styles.rowDivider} />

        <Pressable
          disabled={activeCount === 0 || releasingAll}
          onPress={confirmReleaseAll}
          style={({ pressed }) => [
            styles.listRow,
            pressed && shared.pressed,
            activeCount === 0 && { opacity: 0.5 },
          ]}
        >
          <View style={[styles.rowIcon, { backgroundColor: colors.warnBg }]}>
            <Ionicons name="swap-horizontal" size={18} color={colors.warn} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Release All My Tables</Text>
            <Text style={styles.rowSub}>{activeCount} claimed right now</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.rowDivider} />

        <Pressable
          onPress={() => setSheet('stats')}
          style={({ pressed }) => [styles.listRow, pressed && shared.pressed]}
        >
          <View style={[styles.rowIcon, { backgroundColor: colors.accentBg }]}>
            <Ionicons name="bar-chart" size={18} color={colors.accent} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Performance & Attendance</Text>
            <Text style={styles.rowSub}>
              {summary?.attendance.present_days ?? 0} present ·{' '}
              {summary?.performance.orders_served_count ?? 0} orders served
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      </View>

      {/* Preferences & Profile */}
      <Text style={styles.groupLabel}>SETTINGS</Text>
      <View style={styles.listGroup}>
        <View style={styles.listRow}>
          <View style={[styles.rowIcon, { backgroundColor: colors.crimsonSubtle }]}>
            <Ionicons name={isDark ? 'moon' : 'sunny'} size={18} color={colors.primary} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Dark Mode</Text>
            <Text style={styles.rowSub}>{isDark ? 'Obsidian dark theme' : 'Warm bone light'}</Text>
          </View>
          <Switch
            value={isDark}
            onValueChange={toggleTheme}
            trackColor={{ false: colors.chipBg, true: colors.primary }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={styles.rowDivider} />

        <Pressable
          onPress={() => setSheet('phone')}
          style={({ pressed }) => [styles.listRow, pressed && shared.pressed]}
        >
          <View style={[styles.rowIcon, { backgroundColor: colors.chipBg }]}>
            <Ionicons name="call" size={18} color={colors.ink} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Phone Number</Text>
            <Text style={styles.rowSub}>{phone || 'Not set'}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.rowDivider} />

        <Pressable
          disabled={pushBusy}
          onPress={() => void handleRegisterPush()}
          style={({ pressed }) => [styles.listRow, pressed && shared.pressed]}
        >
          <View style={[styles.rowIcon, { backgroundColor: colors.successBg }]}>
            <Ionicons name="notifications" size={18} color={colors.success} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Push Notifications</Text>
            <Text style={styles.rowSub}>
              {pushPerm === 'granted' ? 'Connected · Tap to refresh' : 'Tap to enable alerts'}
            </Text>
          </View>
          {pushBusy ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="refresh" size={18} color={colors.muted} />
          )}
        </Pressable>

        <View style={styles.rowDivider} />

        <Pressable
          onPress={() => setSheet('server')}
          style={({ pressed }) => [styles.listRow, pressed && shared.pressed]}
        >
          <View style={[styles.rowIcon, { backgroundColor: colors.chipBg }]}>
            <Ionicons name="server" size={18} color={colors.ink} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Server Connection</Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              {serverMode === 'cloud' ? 'Cloud (Render)' : `LAN (${lanIp})`}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      </View>

      {/* Security & Sign Out */}
      <Text style={styles.groupLabel}>ACCOUNT & SECURITY</Text>
      <View style={styles.listGroup}>
        <Pressable
          onPress={() => setSheet('password')}
          style={({ pressed }) => [styles.listRow, pressed && shared.pressed]}
        >
          <View style={[styles.rowIcon, { backgroundColor: colors.chipBg }]}>
            <Ionicons name="key" size={18} color={colors.ink} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Change Password / PIN</Text>
            <Text style={styles.rowSub}>Update your staff login secret</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.rowDivider} />

        <Pressable
          onPress={() => void onSignOut()}
          style={({ pressed }) => [styles.listRow, pressed && shared.pressed]}
        >
          <View style={[styles.rowIcon, { backgroundColor: colors.urgentBg }]}>
            <Ionicons name="log-out" size={18} color={colors.urgent} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={[styles.rowTitle, { color: colors.urgent }]}>Sign Out</Text>
            <Text style={styles.rowSub}>Stops notifications on this device</Text>
          </View>
        </Pressable>
      </View>

      {/* Detail / Edit Modal Sheet */}
      <Modal
        visible={sheet !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            {sheet === 'stats' ? (
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
                <View style={styles.sheetHeader}>
                  <Text style={styles.sheetTitle}>Performance & Attendance</Text>
                  <Pressable onPress={() => setSheet(null)}>
                    <Ionicons name="close" size={22} color={colors.ink} />
                  </Pressable>
                </View>

                {/* Month Switcher */}
                <View style={styles.monthBar}>
                  <Pressable
                    onPress={() => handleChangeMonth(-1)}
                    style={({ pressed }) => [styles.monthNavBtn, pressed && shared.pressed]}
                  >
                    <Ionicons name="chevron-back" size={18} color={colors.ink} />
                  </Pressable>
                  <Text style={styles.monthTitle}>{formatMonthTitle(calendarMonth)}</Text>
                  <Pressable
                    onPress={() => handleChangeMonth(1)}
                    style={({ pressed }) => [styles.monthNavBtn, pressed && shared.pressed]}
                  >
                    <Ionicons name="chevron-forward" size={18} color={colors.ink} />
                  </Pressable>
                </View>

                {/* Filter Pills */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterRow}
                >
                  {FILTER_OPTIONS.map((opt) => {
                    const active = calendarFilter === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        onPress={() => setCalendarFilter(opt.key)}
                        style={[styles.filterPill, active && styles.filterPillActive]}
                      >
                        <Text
                          style={[
                            styles.filterPillText,
                            active && styles.filterPillTextActive,
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {/* Calendar Grid */}
                <View style={styles.calBox}>
                  <View style={styles.calWeekRow}>
                    {WEEKDAYS.map((wd) => (
                      <Text key={wd} style={styles.calWeekText}>
                        {wd}
                      </Text>
                    ))}
                  </View>
                  {monthLoading ? (
                    <ActivityIndicator style={{ paddingVertical: 28 }} color={colors.primary} />
                  ) : (
                    <View style={styles.calGrid}>
                      {calendarCells.map((cell) => {
                        if (!cell.dateStr || cell.dayNum === null) {
                          return <View key={cell.key} style={styles.calCellEmpty} />;
                        }
                        const info = daysByDate.get(cell.dateStr);
                        const st = (info?.attendance_status || '').toUpperCase();
                        const isSelected = selectedDate === cell.dateStr;
                        const matches = matchesCalendarFilter(info);
                        const dotColor =
                          st === 'PRESENT'
                            ? colors.success
                            : st === 'HALF_DAY'
                              ? colors.warn
                              : st === 'PAID_LEAVE' || st === 'LEAVE'
                                ? colors.accent
                                : st === 'ABSENT'
                                  ? colors.urgent
                                  : 'transparent';

                        return (
                          <Pressable
                            key={cell.key}
                            onPress={() => setSelectedDate(cell.dateStr!)}
                            style={[
                              styles.calCell,
                              isSelected && styles.calCellSelected,
                              !matches && { opacity: 0.25 },
                            ]}
                          >
                            <Text
                              style={[
                                styles.calDayNum,
                                shared.tabular,
                                isSelected && { color: '#FFFFFF' },
                              ]}
                            >
                              {cell.dayNum}
                            </Text>
                            <View style={styles.calMetaRow}>
                              {dotColor !== 'transparent' ? (
                                <View style={[styles.calDot, { backgroundColor: dotColor }]} />
                              ) : null}
                              {(info?.orders_served_count ?? 0) > 0 ? (
                                <Text
                                  style={[
                                    styles.calServeTag,
                                    shared.tabular,
                                    isSelected && { color: '#FFFFFF' },
                                  ]}
                                >
                                  {info!.orders_served_count}
                                </Text>
                              ) : null}
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </View>

                {/* Selected Day Detail */}
                {(() => {
                  const sel = daysByDate.get(selectedDate);
                  const st = (sel?.attendance_status || '').toUpperCase();
                  const stLabel =
                    st === 'PRESENT'
                      ? 'Present'
                      : st === 'HALF_DAY'
                        ? 'Half Day'
                        : st === 'PAID_LEAVE' || st === 'LEAVE'
                          ? 'Paid Leave'
                          : st === 'ABSENT'
                            ? 'Absent'
                            : 'No Record';
                  return (
                    <View style={styles.dayDetailCard}>
                      <View style={styles.dayDetailHead}>
                        <Text style={styles.dayDetailDate}>{selectedDate}</Text>
                        <Text style={styles.dayDetailStatus}>{stLabel}</Text>
                      </View>
                      <View style={styles.kpiRow}>
                        <View style={styles.kpiBox}>
                          <Text style={[styles.kpiNum, shared.tabular]}>
                            {sel?.tables_served_count ?? 0}
                          </Text>
                          <Text style={styles.kpiLabel}>Tables</Text>
                        </View>
                        <View style={styles.kpiBox}>
                          <Text style={[styles.kpiNum, shared.tabular]}>
                            {sel?.orders_served_count ?? 0}
                          </Text>
                          <Text style={styles.kpiLabel}>Orders</Text>
                        </View>
                        <View style={styles.kpiBox}>
                          <Text style={[styles.kpiNum, shared.tabular]}>
                            {formatPaise(sel?.sales_total_paise ?? 0)}
                          </Text>
                          <Text style={styles.kpiLabel}>Sales</Text>
                        </View>
                      </View>
                    </View>
                  );
                })()}

                {/* Cycle Summary & Payroll */}
                <Text style={styles.sheetMeta}>
                  Cycle Totals: {summary?.performance.tables_served_count ?? 0} tables ·{' '}
                  {summary?.performance.orders_served_count ?? 0} orders · Present:{' '}
                  {summary?.attendance.present_days ?? 0} · Half:{' '}
                  {summary?.attendance.half_days ?? 0} · Leave:{' '}
                  {summary?.attendance.leave_days ?? 0} · Absent:{' '}
                  {summary?.attendance.absent_days ?? 0}
                </Text>
                {(summary?.payroll_entries || []).length > 0 ? (
                  <View>
                    {summary!.payroll_entries.map((p) => (
                      <View key={p.id} style={styles.payrollRow}>
                        <Text style={styles.payrollType}>
                          {String(p.entry_type || 'PAYROLL')} · {String(p.payroll_month || '')}
                        </Text>
                        <Text style={[styles.payrollAmt, shared.tabular]}>
                          {formatPaise(Number(p.amount_paise) || 0)}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.sheetMeta}>No payroll entries this cycle.</Text>
                )}
              </ScrollView>
            ) : null}

            {sheet === 'phone' ? (
              <>
                <View style={styles.sheetHeader}>
                  <Text style={styles.sheetTitle}>Update Phone Number</Text>
                  <Pressable onPress={() => setSheet(null)}>
                    <Ionicons name="close" size={22} color={colors.ink} />
                  </Pressable>
                </View>
                <TextInput
                  style={shared.input}
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="+91 98765 43210"
                  placeholderTextColor={colors.muted}
                  keyboardType="phone-pad"
                />
                <Pressable
                  disabled={savingPhone}
                  onPress={() => void handleSavePhone()}
                  style={({ pressed }) => [shared.primaryBtn, pressed && shared.pressed]}
                >
                  <Text style={shared.primaryBtnText}>
                    {savingPhone ? 'Saving...' : 'Save Phone'}
                  </Text>
                </Pressable>
              </>
            ) : null}

            {sheet === 'server' ? (
              <>
                <View style={styles.sheetHeader}>
                  <Text style={styles.sheetTitle}>Server Connection</Text>
                  <Pressable onPress={() => setSheet(null)}>
                    <Ionicons name="close" size={22} color={colors.ink} />
                  </Pressable>
                </View>
                <View style={styles.modeRow}>
                  <Pressable
                    onPress={() => void handleSaveServer('cloud')}
                    style={[styles.modeChip, serverMode === 'cloud' && styles.modeChipActive]}
                  >
                    <Text
                      style={[
                        styles.modeChipText,
                        serverMode === 'cloud' && { color: '#FFFFFF' },
                      ]}
                    >
                      Cloud (Render)
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setServerMode('lan')}
                    style={[styles.modeChip, serverMode === 'lan' && styles.modeChipActive]}
                  >
                    <Text
                      style={[
                        styles.modeChipText,
                        serverMode === 'lan' && { color: '#FFFFFF' },
                      ]}
                    >
                      Local LAN Till
                    </Text>
                  </Pressable>
                </View>
                {serverMode === 'lan' ? (
                  <>
                    <TextInput
                      style={shared.input}
                      value={lanIp}
                      onChangeText={setLanIp}
                      placeholder="10.245.108.50"
                      placeholderTextColor={colors.muted}
                      autoCapitalize="none"
                    />
                    <Pressable
                      onPress={() => void handleSaveServer('lan', lanIp)}
                      style={({ pressed }) => [shared.primaryBtn, pressed && shared.pressed]}
                    >
                      <Text style={shared.primaryBtnText}>Save LAN IP</Text>
                    </Pressable>
                  </>
                ) : null}
                <Text style={styles.sheetMeta} numberOfLines={1}>
                  Active: {activeUrl}
                </Text>
              </>
            ) : null}

            {sheet === 'password' ? (
              <>
                <View style={styles.sheetHeader}>
                  <Text style={styles.sheetTitle}>Change Password / PIN</Text>
                  <Pressable onPress={() => setSheet(null)}>
                    <Ionicons name="close" size={22} color={colors.ink} />
                  </Pressable>
                </View>
                <TextInput
                  style={shared.input}
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  placeholder="Current password"
                  placeholderTextColor={colors.muted}
                  secureTextEntry
                />
                <TextInput
                  style={shared.input}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="New password (min 6 chars)"
                  placeholderTextColor={colors.muted}
                  secureTextEntry
                />
                <Pressable
                  disabled={changingPwd}
                  onPress={() => void handleChangePassword()}
                  style={({ pressed }) => [shared.primaryBtn, pressed && shared.pressed]}
                >
                  <Text style={shared.primaryBtnText}>
                    {changingPwd ? 'Updating...' : 'Update Password'}
                  </Text>
                </Pressable>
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
    content: { padding: 16, paddingBottom: 32, gap: 12 },

    // Waiter ID Card
    idCard: {
      borderRadius: 18,
      overflow: 'hidden',
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 4,
    },
    idBanner: {
      backgroundColor: colors.primary,
      paddingHorizontal: 16,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    idBrandRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    idBrandText: {
      color: '#FFFFFF',
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 0.9,
    },
    idStatusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    idStatusOn: { backgroundColor: 'rgba(18, 18, 18, 0.35)' },
    idStatusOff: { backgroundColor: 'rgba(18, 18, 18, 0.55)' },
    idStatusDot: { width: 7, height: 7, borderRadius: 3.5 },
    idStatusText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
    idBody: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    avatarCircle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.crimsonSubtle,
      borderWidth: 2,
      borderColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarInitials: { fontSize: 20, fontWeight: '800', color: colors.primary },
    idIdentity: { flex: 1, gap: 6 },
    idName: { fontSize: 20, fontWeight: '800', color: colors.ink },
    idMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    roleTag: {
      backgroundColor: colors.accentBg,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
    },
    roleTagText: { fontSize: 11, fontWeight: '800', color: colors.warn },
    idLoginText: { fontSize: 12, fontWeight: '600', color: colors.muted },
    idFooter: {
      flexDirection: 'row',
      borderTopWidth: 1,
      borderTopColor: colors.border,
      backgroundColor: colors.bg,
      paddingVertical: 10,
      paddingHorizontal: 12,
    },
    idStatCol: { flex: 1, alignItems: 'center', gap: 2 },
    idDividerV: { width: 1, backgroundColor: colors.border },
    idStatLabel: { fontSize: 10, fontWeight: '700', color: colors.muted, letterSpacing: 0.6 },
    idStatVal: { fontSize: 13, fontWeight: '700', color: colors.ink },

    feedbackBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
    },
    feedbackOk: { backgroundColor: colors.successBg, borderColor: colors.success },
    feedbackErr: { backgroundColor: colors.urgentBg, borderColor: colors.urgentBorder },
    feedbackText: { fontSize: 13, fontWeight: '600', flex: 1 },

    // Modern Grouped Settings List
    groupLabel: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.8,
      color: colors.muted,
      marginTop: 6,
      marginLeft: 4,
    },
    listGroup: {
      borderRadius: 14,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden',
    },
    listRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 56,
    },
    rowDivider: { height: 1, backgroundColor: colors.border, marginLeft: 58 },
    rowIcon: {
      width: 32,
      height: 32,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rowTextWrap: { flex: 1, gap: 1 },
    rowTitle: { fontSize: 15, fontWeight: '600', color: colors.ink },
    rowSub: { fontSize: 12, color: colors.muted },

    // Bottom Sheet Modal
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(9, 10, 13, 0.6)',
      justifyContent: 'flex-end',
    },
    modalSheet: {
      backgroundColor: colors.card,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: colors.border,
      padding: 20,
      gap: 14,
      maxHeight: '90%',
    },
    monthBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    monthNavBtn: {
      width: 36,
      height: 36,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monthTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
    filterRow: { gap: 8, paddingVertical: 2 },
    filterPill: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.chipBg,
    },
    filterPillActive: { backgroundColor: colors.primary },
    filterPillText: { fontSize: 12, fontWeight: '700', color: colors.ink },
    filterPillTextActive: { color: '#FFFFFF' },
    calBox: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      padding: 10,
      gap: 6,
    },
    calWeekRow: { flexDirection: 'row' },
    calWeekText: {
      width: '14.28%',
      textAlign: 'center',
      fontSize: 11,
      fontWeight: '700',
      color: colors.muted,
    },
    calGrid: { flexDirection: 'row', flexWrap: 'wrap' },
    calCellEmpty: { width: '14.28%', height: 44 },
    calCell: {
      width: '14.28%',
      height: 44,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    calCellSelected: { backgroundColor: colors.primary },
    calDayNum: { fontSize: 13, fontWeight: '700', color: colors.ink },
    calMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 12 },
    calDot: { width: 6, height: 6, borderRadius: 3 },
    calServeTag: { fontSize: 9, fontWeight: '800', color: colors.primary },
    dayDetailCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      padding: 12,
      gap: 10,
    },
    dayDetailHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    dayDetailDate: { fontSize: 14, fontWeight: '700', color: colors.ink },
    dayDetailStatus: { fontSize: 12, fontWeight: '800', color: colors.primary },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    sheetTitle: { fontSize: 18, fontWeight: '700', color: colors.ink },
    sheetMeta: { fontSize: 13, color: colors.muted, lineHeight: 19 },
    kpiRow: { flexDirection: 'row', gap: 10 },
    kpiBox: {
      flex: 1,
      backgroundColor: colors.bg,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      paddingVertical: 12,
      alignItems: 'center',
      gap: 2,
    },
    kpiNum: { fontSize: 22, fontWeight: '800', color: colors.ink },
    kpiLabel: { fontSize: 11, fontWeight: '600', color: colors.muted },
    payrollRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    payrollType: { fontSize: 14, fontWeight: '600', color: colors.ink },
    payrollAmt: { fontSize: 14, fontWeight: '700', color: colors.ink },
    modeRow: { flexDirection: 'row', gap: 10 },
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
    modeChipText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  });
