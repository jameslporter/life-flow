import Constants from 'expo-constants';
import { Platform } from 'react-native';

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

type Extra = { serverUrl?: string; syncEnabled?: boolean };
const extra = () => (Constants.expoConfig?.extra ?? {}) as Extra;

function configuredUrl() {
  const configured = extra().serverUrl;
  return configured ? configured.replace(/\/+$/, '') : null;
}

/**
 * Whether this build has a sync server to sign in to. Sign-in stays hidden on every
 * platform, the web included, until app.json's `extra.syncEnabled` is true, so builds
 * made before the server is running don't offer it.
 */
export function syncAvailable() {
  if (process.env.EXPO_PUBLIC_SERVER_URL) return true;
  return extra().syncEnabled === true && !!configuredUrl() && !!getServerUrl();
}
