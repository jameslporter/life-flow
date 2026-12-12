import type { Config } from './config.ts';
import { VERIFY_PATH } from './auth.ts';

/**
 * The two files that let iOS (universal links) and Android (app links) open sign-in
 * links in the app instead of the browser. Both systems fetch them from the site itself,
 * so Caddy passes /.well-known/ to this server.
 */
export function appleAppSiteAssociation(config: Config) {
  const appIds = config.apple.teamId ? [`${config.apple.teamId}.${config.apple.bundleId}`] : [];
  return {
    applinks: {
      details: [{ appIDs: appIds, components: [{ '/': `${VERIFY_PATH}*`, comment: 'Sign-in links' }] }],
    },
  };
}

export function assetLinks(config: Config) {
  if (config.android.certSha256.length === 0) return [];
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: config.android.packageName,
        sha256_cert_fingerprints: config.android.certSha256,
      },
    },
  ];
}
