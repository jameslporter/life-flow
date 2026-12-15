import type { DatabaseSync } from 'node:sqlite';

import { expo } from '@better-auth/expo';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { emailOTP, magicLink } from 'better-auth/plugins';

import type { Config } from './config.ts';
import type { Mailer } from './mail.ts';

/** How long a sign-in link works. */
export const LINK_MINUTES = 10;

/** The path the emailed link opens. iOS and Android open it in the app (see well-known.ts). */
export const VERIFY_PATH = '/auth/verify';

/**
 * The email-code routes nobody uses. The sign-in email carries a code beside the link, made
 * when the link is (below), so the only code route the app needs is the one that signs in.
 * Turning the rest off means a code can't be sent on its own, or used for anything else.
 */
const UNUSED_CODE_PATHS = [
  '/email-otp/send-verification-otp',
  '/email-otp/check-verification-otp',
  '/email-otp/verify-email',
  '/email-otp/request-password-reset',
  '/forget-password/email-otp',
  '/email-otp/reset-password',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
];

type Options = {
  config: Config;
  db: DatabaseSync;
  mailer: Mailer;
  /** Runs after an account is deleted, to remove its synced lists. */
  onUserDeleted: (userId: string) => Promise<void>;
};

export function createAuth({ config, db, mailer, onUserDeleted }: Options) {
  const auth = betterAuth({
    appName: 'MindAll',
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
    disabledPaths: UNUSED_CODE_PATHS,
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
          // The same email carries a 6-digit code, for when the link opens in a browser
          // instead of the app: the app has a box to type it in. Either one signs in.
          const code = await auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } });
          await mailer.sendSignInLink({ to: email, link, code, minutes: LINK_MINUTES });
        },
      }),
      emailOTP({
        expiresIn: LINK_MINUTES * 60,
        // Three wrong tries and the code stops working; asking again sends a new one.
        allowedAttempts: 3,
        // Only a hash is kept, like a password, so the database never holds a working code.
        storeOTP: 'hashed',
        // Codes go out only in the sign-in email above (see UNUSED_CODE_PATHS).
        sendVerificationOTP: async () => {
          throw new Error('Sign-in codes are sent with the sign-in link');
        },
      }),
      expo(),
    ],
  });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;

/** Creates or updates Better Auth's tables in auth.db. */
export async function migrate(auth: Auth) {
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();
}
