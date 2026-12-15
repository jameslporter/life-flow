import { expoClient } from '@better-auth/expo/client';
import { emailOTPClient, magicLinkClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';

import { getServerUrl } from './serverUrl';

function create() {
  return createAuthClient({
    baseURL: getServerUrl() ?? undefined,
    plugins: [
      magicLinkClient(),
      emailOTPClient(),
      // Keeps the session cookie in the Keychain / Keystore and sends it with every request.
      expoClient({ scheme: 'lifeflow', storagePrefix: 'lifeflow', storage: SecureStore }),
    ],
  });
}

let client: ReturnType<typeof create> | null = null;

export function getAuthClient() {
  client ??= create();
  return client;
}

/** The stored session cookie, for the sync connection (React Native's WebSocket sends no cookies itself). */
export async function getSessionCookie(): Promise<string | null> {
  return (await getAuthClient().getCookie()) || null;
}
