import AsyncStorage from '@react-native-async-storage/async-storage';

/** Where everything lived before the move to TinyBase. Read once to migrate, never written. */
const LEGACY_KEY = 'life-flow/v1';
/** Device-only settings. They never sync, because each device has its own reminders. */
const SETTINGS_KEY = 'life-flow/settings';
/**
 * Set once the v1 data has been imported. The v1 blob itself is never deleted, so without
 * this a device that signs out (which deletes its signed-out copy) would import it again.
 */
const LEGACY_IMPORTED_KEY = 'life-flow/v1-imported';

export type Settings = {
  /** Send a local notification each morning on days that have tasks. */
  reminderEnabled: boolean;
  reminderHour: number;
  reminderMinute: number;
  /** Start the Live Activity (iOS) or pinned notification (Android) whenever the app opens. */
  liveActivityOnOpen: boolean;
  /** The user closed the Today screen's prompt to add the home screen widget (Android). */
  widgetPromptDismissed: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  reminderEnabled: false,
  reminderHour: 7,
  reminderMinute: 0,
  liveActivityOnOpen: false,
  widgetPromptDismissed: false,
};

/** A new install starts with the morning reminder and the Live Activity / pinned notification on. */
export const NEW_USER_SETTINGS: Partial<Settings> = { reminderEnabled: true, liveActivityOnOpen: true };

/** The v1 data shape, kept only for the migration. */
export type LegacyData = {
  tasks: { id: string; title: string; group: string; days: number[]; createdAt: number }[];
  completions: Record<string, string[]>;
  settings?: Partial<Settings>;
};

/** Reads the v1 blob, or null when there is none or it can't be read. */
async function readLegacy(): Promise<LegacyData | null> {
  try {
    const raw = await AsyncStorage.getItem(LEGACY_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** The v1 data to import, or null when there is none or it was already imported. */
export async function loadLegacy(): Promise<LegacyData | null> {
  if (await AsyncStorage.getItem(LEGACY_IMPORTED_KEY).catch(() => null)) return null;
  return readLegacy();
}

export async function markLegacyImported() {
  await AsyncStorage.setItem(LEGACY_IMPORTED_KEY, '1');
}

/** Reads device settings, carrying them over from v1 the first time. */
export async function loadSettings(): Promise<Partial<Settings>> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Fall through to the defaults below.
  }
  const legacy = await readLegacy();
  return legacy ? (legacy.settings ?? {}) : NEW_USER_SETTINGS;
}

export async function saveSettings(settings: Partial<Settings>) {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
