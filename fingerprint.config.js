// Settings for the "fingerprint" runtime version in app.json. A change to anything the
// fingerprint covers gives the app a new runtime version, which needs a new store build;
// everything else can go out as an EAS Update.
const { SourceSkips } = require('expo/fingerprint');

/** @type {import('expo/fingerprint').Config} */
module.exports = {
  // Expo's default ("balanced") skips, plus the whole package.json "scripts" section:
  // this app has no android/ios folders, so its scripts never change the native build.
  sourceSkips:
    SourceSkips.PackageJsonAndroidAndIosScriptsIfNotContainRun |
    SourceSkips.ExpoConfigVersions |
    SourceSkips.ExpoConfigRuntimeVersionIfString |
    SourceSkips.EasJson |
    SourceSkips.Easignore |
    SourceSkips.AutolinkingConfigPaths |
    SourceSkips.PackageJsonScriptsAll,
};
