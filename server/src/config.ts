/**
 * Settings, read from environment variables (in production, server.env next to
 * compose.yaml, plus HOST, PORT and DATA_DIR from compose.yaml). See server/.env.example
 * and docs/sync-and-sign-in.md.
 */
export type Config = {
  /** The public HTTPS address of the MindAll web app, e.g. https://life-flow.example.com. */
  publicUrl: string;
  host: string;
  port: number;
  /** Folder for auth.db and sync.db. */
  dataDir: string;
  /** Signs session cookies. At least 32 random characters. */
  secret: string;
  mail: MailConfig;
  /** Extra origins allowed to call the sign-in API, besides publicUrl and the app's scheme. */
  trustedOrigins: string[];
  /** Request headers that carry the visitor's IP address, for rate limiting. */
  clientIpHeaders: string[];
  /** The app's URL scheme (app.json "scheme"). */
  appScheme: string;
  apple: { teamId: string; bundleId: string };
  android: { packageName: string; certSha256: string[] };
  /** For Expo's push service. Needed only if push security is turned on for the project on expo.dev. */
  expoAccessToken: string;
};

export type MailConfig =
  /** Sends through Resend's email API (resend.com). baseUrl is only for tests. */
  | { transport: 'resend'; from: string; apiKey: string; baseUrl?: string }
  /** Prints sign-in links to the log instead of emailing them. For local testing only. */
  | { transport: 'log'; from: string };

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) problems.push(`${name} is not set`);
    return value ?? '';
  };

  const publicUrl = required('PUBLIC_URL').replace(/\/+$/, '');
  if (publicUrl && !/^https?:\/\/[^/]+$/.test(publicUrl)) {
    problems.push('PUBLIC_URL must be an address with no path, such as https://life-flow.example.com');
  }
  const secret = required('BETTER_AUTH_SECRET');
  if (secret && secret.length < 32) problems.push('BETTER_AUTH_SECRET must be at least 32 characters');

  const transport = env.MAIL_TRANSPORT?.trim() || 'resend';
  const from = required('MAIL_FROM');
  let mail: MailConfig;
  if (transport === 'log') {
    mail = { transport: 'log', from };
  } else if (transport === 'resend') {
    const apiKey = required('RESEND_API_KEY');
    if (apiKey && !apiKey.startsWith('re_')) problems.push('RESEND_API_KEY should start with re_');
    const baseUrl = env.RESEND_BASE_URL?.trim() || undefined;
    mail = { transport: 'resend', from, apiKey, baseUrl };
  } else {
    problems.push(`MAIL_TRANSPORT must be resend or log, not ${transport}`);
    mail = { transport: 'log', from };
  }

  const port = Number(env.PORT ?? 8048);
  if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push('PORT must be a port number');

  if (problems.length > 0) throw new Error(`MindAll server settings:\n- ${problems.join('\n- ')}`);

  return {
    publicUrl,
    host: env.HOST?.trim() || '127.0.0.1',
    port,
    dataDir: env.DATA_DIR?.trim() || './data',
    secret,
    mail,
    trustedOrigins: list(env.TRUSTED_ORIGINS),
    clientIpHeaders: list(env.CLIENT_IP_HEADERS ?? 'x-forwarded-for'),
    appScheme: env.APP_SCHEME?.trim() || 'lifeflow',
    apple: {
      teamId: env.APPLE_TEAM_ID?.trim() ?? '',
      bundleId: env.IOS_BUNDLE_ID?.trim() || 'com.hackerswagger.lifeflow',
    },
    android: {
      packageName: env.ANDROID_PACKAGE?.trim() || 'com.hackerswagger.lifeflow',
      certSha256: list(env.ANDROID_CERT_SHA256),
    },
    expoAccessToken: env.EXPO_ACCESS_TOKEN?.trim() ?? '',
  };
}
