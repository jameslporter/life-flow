import type { DatabaseSync } from 'node:sqlite';

import { expo } from '@better-auth/expo';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { magicLink } from 'better-auth/plugins';

import type { Config } from './config.ts';
import type { Mailer } from './mail.ts';

/** How long a sign-in link works. */
export const LINK_MINUTES = 10;

/** The path the emailed link opens. iOS and Android open it in the app (see well-known.ts). */
export const VERIFY_PATH = '/auth/verify';

type Options = {
  config: Config;
  db: DatabaseSync;
  mailer: Mailer;
  /** Runs after an account is deleted, to remove its synced lists. */
  onUserDeleted: (userId: string) => Promise<void>;
};

export function createAuth({ config, db, mailer, onUserDeleted }: Options) {
  return betterAuth({
    appName: 'Life flow',
    baseURL: config.publicUrl,
    basePath: '/api/auth',
    secret: config.secret,
    database: db,
    telemetry: { enabled: false },
    trustedOrigins: [config.publicUrl, `${config.appScheme}://`, ...config.trustedOrigins],
    session: {
      // Stay signed in for 90 days after the app was last used.
      expiresIn: 60 * 60 * 24 * 90,
      updateAge: 60 * 60 * 24,
    },
    user: {
      // Anyone can make an account, so anyone must be able to delete it (App Store rule).
      // Deleting needs a sign-in from the last day; the app offers a fresh link otherwise.
      deleteUser: {
        enabled: true,
        afterDelete: async (user) => onUserDeleted(user.id),
      },
    },
    rateLimit: { enabled: true, storage: 'memory' },
    advanced: {
      ipAddress: { ipAddressHeaders: config.clientIpHeaders },
    },
    plugins: [
      magicLink({
        expiresIn: LINK_MINUTES * 60,
        sendMagicLink: async ({ email, token }) => {
          // The link goes to the app's own page rather than straight to the API, so the
          // same address opens the app on phones (universal and app links) and the web
          // app everywhere else. That page finishes the sign-in.
          const link = `${config.publicUrl}${VERIFY_PATH}?token=${encodeURIComponent(token)}`;
          await mailer.sendSignInLink({ to: email, link, minutes: LINK_MINUTES });
        },
      }),
      expo(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Creates or updates Better Auth's tables in auth.db. */
export async function migrate(auth: Auth) {
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();
}
