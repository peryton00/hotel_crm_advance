import { StyleSheet } from 'react-native';

export const colors = {
  bg: '#F6F5F2',
  card: '#FFFFFF',
  ink: '#141413',
  muted: '#6E6D68',
  border: '#E5E3DC',
  primary: '#141413',
  primaryText: '#FFFFFF',
  accent: '#1D4ED8',
  urgent: '#DC2626',
  urgentBg: '#FEF2F2',
  urgentBorder: '#FECACA',
  success: '#15803D',
  successBg: '#F0FDF4',
  warn: '#B45309',
  warnBg: '#FFFBEB',
  chipBg: '#ECEAE4',
};

export const shared = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
    minHeight: 48,
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    color: colors.primaryText,
    fontSize: 16,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.98 }],
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
