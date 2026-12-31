import { Platform, Vibration } from 'react-native';
import * as Device from 'expo-device';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { registerPushToken } from './api';

export const WAITER_ALERT_CHANNEL_ID = 'waiter-alerts';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

let attentionTimer: ReturnType<typeof setInterval> | null = null;
let attentionActive = false;

export async function ensureNotificationChannel(): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(WAITER_ALERT_CHANNEL_ID, {
      name: 'Waiter Floor Alerts',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 350, 200, 350],
      sound: 'default',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      enableVibrate: true,
      bypassDnd: true,
    });
  }
}

export async function configureAndRegisterPush(): Promise<string | null> {
  await ensureNotificationChannel();

  if (!Device.isDevice) {
    return null;
  }

  const existing = await Notifications.getPermissionsAsync();
  let finalStatus = existing.status;
  if (finalStatus !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    finalStatus = requested.status;
  }
  if (finalStatus !== 'granted') {
    return null;
  }

  try {
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const tokenResp = projectId
      ? await Notifications.getExpoPushTokenAsync({ projectId })
      : await Notifications.getExpoPushTokenAsync();

    const pushToken = tokenResp.data;
    if (pushToken) {
      await registerPushToken(pushToken, Platform.OS);
    }
    return pushToken || null;
  } catch {
    // Local LAN / Expo Go without EAS projectId still delivers lock-screen local notifications via SSE
    return null;
  }
}

export async function showLocalWaiterNotification(
  title: string,
  body: string,
  data?: Record<string, unknown>
): Promise<void> {
  try {
    await ensureNotificationChannel();
    const perms = await Notifications.getPermissionsAsync();
    if (perms.status !== 'granted') return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: 'default',
        priority: Notifications.AndroidNotificationPriority.MAX,
        data: data || {},
        ...(Platform.OS === 'android' ? { channelId: WAITER_ALERT_CHANNEL_ID } : {}),
      },
      trigger: null,
    });
  } catch {
    // Ignore notification scheduling errors on unsupported platforms
  }
}

export function triggerHaptic(kind: 'tap' | 'success' | 'warning' | 'error' = 'tap'): void {
  try {
    if (kind === 'success') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (kind === 'warning') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } else if (kind === 'error') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
  } catch {
    // Ignore haptic errors on simulators/web
  }
}

export function startAttentionVibration(): void {
  if (attentionActive) return;
  attentionActive = true;
  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate([0, 450, 260, 450, 750], true);
    } else {
      Vibration.vibrate([450, 450]);
      attentionTimer = setInterval(() => {
        if (attentionActive) {
          Vibration.vibrate([450, 450]);
        }
      }, 1700);
    }
  } catch {
    attentionActive = false;
  }
}

export function stopAttentionVibration(): void {
  if (!attentionActive && !attentionTimer) return;
  attentionActive = false;
  if (attentionTimer) {
    clearInterval(attentionTimer);
    attentionTimer = null;
  }
  try {
    Vibration.cancel();
  } catch {
    // Ignore
  }
}
