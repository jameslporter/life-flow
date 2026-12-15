import { Observe, ObserveRoot } from 'expo-observe';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { GlanceSync } from '@/components/GlanceSync';
import { HeaderLink } from '@/components/HeaderButton';
import { PushSync } from '@/components/PushSync';
import { StoreProvider } from '@/lib/store';
import { useTheme } from '@/lib/theme';

// Expo Observe: startup and per-route timings from release builds (debug builds send nothing).
// The Expo Router integration has to be turned on here, before any screen mounts.
Observe.configure({ integrations: { 'expo-router': true } });

function RootLayout() {
  const theme = useTheme();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <StoreProvider>
      <GlanceSync />
      <PushSync />
      <StatusBar style="auto" />
      <Stack
        screenOptions={({ navigation, route }) => ({
          headerStyle: { backgroundColor: theme.background },
          headerTintColor: theme.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: theme.background },
          // A screen opened straight from a link or the address bar (the account page after
          // signing in on the web, say) has nothing to go back to, so it gets a way Home.
          ...(route.name !== 'index' && !navigation.canGoBack()
            ? { headerLeft: () => <HeaderLink href="/" label="Home" replace /> }
            : {}),
        })}>
        <Stack.Screen name="index" options={{ title: 'MindAll' }} />
        <Stack.Screen name="tasks" options={{ title: 'All tasks' }} />
        <Stack.Screen name="reminders" options={{ title: 'Reminders' }} />
        <Stack.Screen name="privacy" options={{ title: 'Privacy policy' }} />
        <Stack.Screen name="account" options={{ title: 'Account and sync' }} />
        <Stack.Screen name="auth/verify" options={{ title: 'Signing in' }} />
        <Stack.Screen name="auth/choose-tasks" options={{ title: 'Your tasks' }} />
        <Stack.Screen name="task/[id]" options={{ presentation: 'modal', title: 'Task' }} />
      </Stack>
    </StoreProvider>
    </GestureHandlerRootView>
  );
}

export default ObserveRoot.wrap(RootLayout);
