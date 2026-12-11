import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { useTheme } from '@/lib/theme';

type Props = {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'plain' | 'danger';
  busy?: boolean;
  disabled?: boolean;
};

/** A full-width button for forms. */
export function Button({ label, onPress, kind = 'primary', busy = false, disabled = false }: Props) {
  const theme = useTheme();
  const filled = kind === 'primary';
  const color = kind === 'danger' ? theme.danger : filled ? theme.primaryText : theme.primary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={({ pressed }) => [
        styles.button,
        filled ? { backgroundColor: theme.primary } : { borderColor: theme.border, borderWidth: 1, backgroundColor: theme.card },
        (pressed || disabled) && { opacity: 0.6 },
      ]}>
      {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.label, { color }]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { borderRadius: 12, paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center', minHeight: 50 },
  label: { fontSize: 16, fontWeight: '600' },
});
