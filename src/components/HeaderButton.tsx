import { Link, type Href } from 'expo-router';
import { Pressable, Text } from 'react-native';

import { useTheme } from '@/lib/theme';

/** A text link for a screen's header. `replace` swaps the current screen out instead of adding one. */
export function HeaderLink({ href, label, replace }: { href: Href; label: string; replace?: boolean }) {
  const theme = useTheme();
  return (
    <Link href={href} replace={replace} asChild>
      <Pressable hitSlop={8} style={{ paddingHorizontal: 8 }}>
        <Text style={{ color: theme.primary, fontSize: 16, fontWeight: '600' }}>{label}</Text>
      </Pressable>
    </Link>
  );
}
