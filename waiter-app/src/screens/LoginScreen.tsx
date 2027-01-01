import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AuthSession,
  getApiBaseUrl,
  loginStaff,
  setApiBaseUrl,
} from '../api';
import { configureAndRegisterPush } from '../push';
import { ThemeColors, useTheme } from '../theme';
import { DEFAULT_API_BASE_URL, formatLocalLanUrl } from '../utils';

interface LoginScreenProps {
  notice?: string | null;
  onSuccess: (session: AuthSession) => void;
}

export function LoginScreen({ notice, onSuccess }: LoginScreenProps) {
  const { isDark, colors, shared, toggleTheme } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverMode, setServerMode] = useState<'cloud' | 'lan'>('cloud');
  const [lanIp, setLanIp] = useState('192.168.1.10');
  const [activeUrl, setActiveUrl] = useState(DEFAULT_API_BASE_URL);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getApiBaseUrl().then((url) => {
      setActiveUrl(url);
      if (url !== DEFAULT_API_BASE_URL) {
        setServerMode('lan');
        const host = url.replace(/^https?:\/\//i, '').replace(/\/api\/v1$/, '').replace(/:3000$/, '');
        if (host) setLanIp(host);
      }
    });
  }, []);

  async function applyServerMode(mode: 'cloud' | 'lan', ip = lanIp) {
    setServerMode(mode);
    const nextUrl = mode === 'cloud' ? DEFAULT_API_BASE_URL : formatLocalLanUrl(ip);
    const saved = await setApiBaseUrl(nextUrl);
    setActiveUrl(saved);
  }

  async function handleLogin() {
    if (!loginId.trim() || !password) {
      setError('Enter your Staff ID and password.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      if (serverMode === 'lan') {
        await applyServerMode('lan', lanIp);
      }
      const session = await loginStaff(loginId, password);
      // Register lock-screen push notifications in background-safe manner
      void configureAndRegisterPush().catch(() => undefined);
      onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.themeRow}>
          <Pressable
            onPress={toggleTheme}
            accessibilityLabel={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            style={({ pressed }) => [styles.themeBtn, pressed && shared.pressed]}
          >
            <Ionicons
              name={isDark ? 'sunny-outline' : 'moon-outline'}
              size={18}
              color={colors.ink}
            />
            <Text style={styles.themeBtnText}>{isDark ? 'Light' : 'Dark'}</Text>
          </Pressable>
        </View>

        <View style={styles.header}>
          <View style={styles.brandBadge}>
            <Ionicons name="restaurant" size={24} color={colors.primary} />
          </View>
          <Text style={styles.eyebrow}>GURUKRIPA DHABA · FLOOR</Text>
          <Text style={styles.title}>Waiter Floor</Text>
          <Text style={styles.subtitle}>
            Sign in with your floor staff credentials to receive table alerts and take orders.
          </Text>
        </View>

        <View style={[shared.card, styles.formCard]}>
          <View style={styles.field}>
            <Text style={styles.label}>Staff ID / Email / Phone</Text>
            <TextInput
              style={shared.input}
              value={loginId}
              onChangeText={setLoginId}
              placeholder="e.g. waiter.rahul"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="next"
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Password / PIN</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                style={[shared.input, styles.passwordInput]}
                value={password}
                onChangeText={setPassword}
                placeholder="Enter password"
                placeholderTextColor={colors.muted}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                returnKeyType="done"
                onSubmitEditing={handleLogin}
              />
              <Pressable
                onPress={() => setShowPassword((v) => !v)}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                style={styles.eyeBtn}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.muted}
                />
              </Pressable>
            </View>
          </View>

          {error || notice ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error || notice}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={handleLogin}
            disabled={loading}
            style={({ pressed }) => [
              shared.primaryBtn,
              pressed && shared.pressed,
              loading && { opacity: 0.6 },
            ]}
          >
            {loading ? (
              <ActivityIndicator color={colors.primaryText} />
            ) : (
              <Text style={shared.primaryBtnText}>Sign In</Text>
            )}
          </Pressable>
        </View>

        <Pressable
          onPress={() => setShowServerConfig((v) => !v)}
          style={({ pressed }) => [styles.serverToggle, pressed && shared.pressed]}
        >
          <Text style={styles.serverToggleText}>
            Server: {serverMode === 'cloud' ? 'Cloud (Render)' : 'Local LAN Till'} ·{' '}
            {showServerConfig ? 'Hide' : 'Configure'}
          </Text>
        </Pressable>

        {showServerConfig ? (
          <View style={[shared.card, styles.serverCard]}>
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
              <View style={styles.field}>
                <Text style={styles.label}>Till IP Address (port 3000)</Text>
                <View style={styles.lanRow}>
                  <TextInput
                    style={[shared.input, { flex: 1 }]}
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
                    style={({ pressed }) => [styles.saveBtn, pressed && shared.pressed]}
                  >
                    <Text style={styles.saveBtnText}>Save</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            <Text style={styles.activeUrlText} numberOfLines={1}>
              {activeUrl}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    scroll: {
      flexGrow: 1,
      justifyContent: 'center',
      padding: 20,
      gap: 16,
    },
    themeRow: { alignItems: 'flex-end' },
    themeBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      minHeight: 38,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    themeBtnText: { fontSize: 13, fontWeight: '600', color: colors.ink },
    header: { gap: 6, marginBottom: 4 },
    brandBadge: {
      width: 48,
      height: 48,
      borderRadius: 14,
      backgroundColor: colors.crimsonSubtle,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 4,
    },
    eyebrow: {
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 1.1,
      color: colors.primary,
    },
    title: {
      fontSize: 32,
      fontWeight: '700',
      color: colors.ink,
      letterSpacing: -0.5,
    },
    subtitle: {
      fontSize: 15,
      lineHeight: 21,
      color: colors.muted,
    },
    formCard: { gap: 14 },
    field: { gap: 6 },
    label: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.ink,
    },
    passwordWrap: { position: 'relative', justifyContent: 'center' },
    passwordInput: { paddingRight: 46 },
    eyeBtn: {
      position: 'absolute',
      right: 6,
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },
    errorBox: {
      backgroundColor: colors.urgentBg,
      borderColor: colors.urgentBorder,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
    },
    errorText: {
      color: colors.urgent,
      fontSize: 14,
      fontWeight: '500',
    },
    serverToggle: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 44,
    },
    serverToggleText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.muted,
    },
    serverCard: { gap: 12 },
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
    modeChipActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    modeChipText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.ink,
    },
    modeChipTextActive: {
      color: colors.primaryText,
    },
    lanRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    saveBtn: {
      minHeight: 48,
      paddingHorizontal: 16,
      borderRadius: 12,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveBtnText: {
      color: '#121212',
      fontWeight: '700',
      fontSize: 15,
    },
    activeUrlText: {
      fontSize: 12,
      color: colors.muted,
    },
  });
