import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { getSessionCookie } from './authClient';
import { getServerUrl } from './serverUrl';

/**
 * The app's side of sharing tasks with one other person (server/src/sharing.ts): asks the
 * server who the person shares with, sends and answers invites, and keeps the last answer
 * on the device so the shared list opens offline too.
 */

export type Person = { id: string; email: string; name: string };

export type SharingStatus = {
  partner: Person | null;
  /** The shared list's id on the server, while sharing. */
  listId: string | null;
  sent: { email: string } | null;
  received: { id: string; from: Person }[];
};

export const NOT_SHARING: SharingStatus = { partner: null, listId: null, sent: null, received: [] };

/** A refused sharing request, with the server's reason in words for the person. */
export class SharingError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(MESSAGES[code] ?? 'That didn’t work. Check your connection and try again.');
    this.code = code;
  }
}

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL: 'That doesn’t look like an email address.',
  SELF: 'That’s your own address. Enter the other person’s.',
  ALREADY_SHARING: 'You already share tasks with someone. Stop sharing first to invite someone else.',
  THEY_ARE_SHARING: 'They share tasks with someone else now, so this invite can’t be accepted.',
  NO_INVITE: 'That invite isn’t there anymore. Ask them to send a new one.',
  UNAUTHORIZED: 'Your sign-in has ended. Sign in again first.',
  NOT_AVAILABLE: 'Sharing isn’t set up on the server yet.',
};

/** What to call someone: their name, or the part of their email address before the @. */
export function displayName(person: Pick<Person, 'name' | 'email'>): string {
  return person.name.trim() || person.email.split('@')[0];
}

async function call(path: string, body?: object): Promise<SharingStatus> {
  const base = getServerUrl();
  if (!base) throw new SharingError('NOT_AVAILABLE');
  const cookie = await getSessionCookie();
  const headers: Record<string, string> = {};
  if (body) headers['content-type'] = 'application/json';
  // Phones send the stored session cookie themselves; the web browser sends its own.
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${base}/api/sharing${path}`, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    credentials: Platform.OS === 'web' ? 'include' : 'omit',
  });
  // An older server without sharing answers 404 for everything under /api/sharing.
  if (res.status === 404) throw new SharingError('NOT_AVAILABLE');
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new SharingError(json?.code ?? 'SERVER_ERROR');
  return json as SharingStatus;
}

export const sharingApi = {
  status: () => call(''),
  invite: (email: string) => call('/invite', { email: email.trim() }),
  cancel: () => call('/cancel', {}),
  accept: (id: string) => call('/accept', { id }),
  decline: (id: string) => call('/decline', { id }),
  stop: () => call('/stop', {}),
};

const cacheKey = (userId: string) => `life-flow/sharing/${userId}`;

/** The last sharing status this device heard from the server, for an account. */
export async function loadSharing(userId: string): Promise<SharingStatus | null> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(userId));
    return raw ? { ...NOT_SHARING, ...JSON.parse(raw) } : null;
  } catch {
    return null;
  }
}

export async function saveSharing(userId: string, status: SharingStatus | null) {
  if (status) await AsyncStorage.setItem(cacheKey(userId), JSON.stringify(status));
  else await AsyncStorage.removeItem(cacheKey(userId));
}
