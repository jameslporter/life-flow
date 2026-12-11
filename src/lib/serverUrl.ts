import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** The address in app.json until a real one is set. Sign-in stays hidden while it's there. */
export const PLACEHOLDER_HOST = 'life-flow.example.com';

/**
 * Where the sign-in and sync server is: the Life flow web address, whose Caddy passes
 * /api/ and /sync/ to the server (docs/sync-and-sign-in.md).
 * - Phones use `expo.extra.serverUrl` in app.json.
 * - The web app uses the address it was loaded from, so its session cookie is first-party.
 *   EXPO_PUBLIC_SERVER_URL overrides both, for testing against another server.
 */
export function getServerUrl(): string | null {
  const override = process.env.EXPO_PUBLIC_SERVER_URL;
  if (override) return override.replace(/\/+$/, '');
  if (Platform.OS === 'web') return typeof location === 'undefined' ? null : location.origin;
  return configuredUrl();
}

function configuredUrl() {
  const configured = (Constants.expoConfig?.extra as { serverUrl?: string } | undefined)?.serverUrl;
  return configured ? configured.replace(/\/+$/, '') : null;
}

/**
 * Whether this build has a sync server to sign in to. Sign-in stays hidden on every
 * platform, the web included, until app.json's `extra.serverUrl` is a real address.
 */
export function syncAvailable() {
  if (process.env.EXPO_PUBLIC_SERVER_URL) return true;
  const configured = configuredUrl();
  return !!configured && !configured.includes(PLACEHOLDER_HOST) && !!getServerUrl();
}
