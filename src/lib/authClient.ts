import { emailOTPClient, magicLinkClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

import { getServerUrl } from './serverUrl';

function create() {
  // Web: same address as the page, so the browser keeps the session cookie and sends it
  // with the sync connection too.
  return createAuthClient({ baseURL: getServerUrl() ?? undefined, plugins: [magicLinkClient(), emailOTPClient()] });
}

let client: ReturnType<typeof create> | null = null;

/** Better Auth's client, made on first use (the web export renders pages without a location). */
export function getAuthClient() {
  client ??= create();
  return client;
}

/** Web: the browser sends the session cookie itself. */
export async function getSessionCookie(): Promise<string | null> {
  return null;
}
