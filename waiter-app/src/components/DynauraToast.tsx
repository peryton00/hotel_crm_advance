import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export type DynauraToastType = 'success' | 'warning' | 'error' | 'info';

export interface DynauraToastData {
  id: number;
  title: string;
  body: string;
  type: DynauraToastType;
  actionLabel?: string;
}

interface DynauraToastProps {
  toast: DynauraToastData | null;
  topOffset?: number;
  durationMs?: number;
  onAction: () => void;
  onDismiss: () => void;
}

const TONE_MAP: Record<
  DynauraToastType,
  { accent: string; bg: string; icon: keyof typeof Ionicons.glyphMap }
> = {
  success: {
    accent: '#22C55E',
    bg: 'rgba(34, 197, 94, 0.18)',
    icon: 'checkmark-circle',
  },
  warning: {
    accent: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.18)',
    icon: 'notifications',
  },
  error: {
    accent: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.18)',
    icon: 'alert-circle',
  },
  info: {
    accent: '#3B82F6',
    bg: 'rgba(59, 130, 246, 0.18)',
    icon: 'information-circle',
  },
};

export function DynauraToast({
  toast,
  topOffset = 10,
  durationMs = 4000,
  onAction,
  onDismiss,
}: DynauraToastProps) {
  const translateY = useRef(new Animated.Value(-40)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.88)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const progress = useRef(new Animated.Value(1)).current;

  const dismissAnimated = useRef(() => {});
  dismissAnimated.current = () => {
    Animated.parallel([
      Animated.timing(translateY, {
        toValue: -28,
        duration: 180,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(scale, {
        toValue: 0.92,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start(() => {
      onDismiss();
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dy) > 6 || Math.abs(g.dx) > 10,
      onPanResponderMove: (_, g) => {
        if (g.dy < 0) translateY.setValue(g.dy);
        translateX.setValue(g.dx * 0.65);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy < -24 || g.vy < -0.5 || Math.abs(g.dx) > 75) {
          dismissAnimated.current();
        } else {
          Animated.parallel([
            Animated.spring(translateY, {
              toValue: 0,
              tension: 240,
              friction: 22,
              useNativeDriver: true,
            }),
            Animated.spring(translateX, {
              toValue: 0,
              tension: 240,
              friction: 22,
              useNativeDriver: true,
            }),
          ]).start();
        }
      },
    })
  ).current;

  useEffect(() => {
    if (!toast) return;
    translateY.setValue(-36);
    translateX.setValue(0);
    scale.setValue(0.88);
    opacity.setValue(0);
    progress.setValue(1);

    Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        tension: 250,
        friction: 20,
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        tension: 250,
        friction: 20,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    const timerAnim = Animated.timing(progress, {
      toValue: 0,
      duration: durationMs,
      easing: Easing.linear,
      useNativeDriver: false,
    });
    timerAnim.start(({ finished }) => {
      if (finished) {
        dismissAnimated.current();
      }
    });

    return () => {
      timerAnim.stop();
    };
  }, [toast, durationMs, translateY, translateX, scale, opacity, progress]);

  if (!toast) return null;

  const tone = TONE_MAP[toast.type];
  const progressWidth = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={[styles.host, { top: topOffset }]} pointerEvents="box-none">
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.card,
          {
            opacity,
            transform: [{ translateY }, { translateX }, { scale }],
          },
        ]}
      >
        <Pressable
          onPress={onAction}
          style={({ pressed }) => [styles.inner, pressed && { opacity: 0.9 }]}
        >
          <View style={[styles.iconWrap, { backgroundColor: tone.bg }]}>
            <Ionicons name={tone.icon} size={18} color={tone.accent} />
          </View>
          <View style={styles.textWrap}>
            <Text style={styles.title} numberOfLines={1}>
              {toast.title}
            </Text>
            <Text style={styles.body} numberOfLines={2}>
              {toast.body}
            </Text>
          </View>
          {toast.actionLabel ? (
            <View style={styles.actionPill}>
              <Text style={styles.actionText}>{toast.actionLabel}</Text>
            </View>
          ) : null}
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              dismissAnimated.current();
            }}
            hitSlop={10}
            style={styles.closeBtn}
          >
            <Ionicons name="close" size={15} color="#94A3B8" />
          </Pressable>
        </Pressable>
        <View style={styles.timerTrack}>
          <Animated.View
            style={[
              styles.timerFill,
              { backgroundColor: tone.accent, width: progressWidth },
            ]}
          />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 200,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 18,
    backgroundColor: '#111318',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOpacity: 0.34,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 14,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: -0.1,
  },
  body: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  actionPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  actionText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
  timerTrack: {
    height: 2.5,
    width: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  timerFill: {
    height: '100%',
  },
});
