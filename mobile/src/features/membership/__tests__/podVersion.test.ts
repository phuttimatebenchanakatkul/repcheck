/**
 * CocoaPods stopped taking new releases in December 2026, and react-native-purchases 11.2 onwards asks it for versions that never
 * got there: the iOS build fails with "could not find compatible versions". Nothing on a PC or in CI installs pods, so this is
 * the only place an upgrade shows up before a build does. Move the pin only after checking that the PurchasesHybridCommon version
 * the new release's podspec names exists on cdn.cocoapods.org (or after the app takes RevenueCat from Swift Package Manager).
 */
const pkg = require('../../../../package.json') as { dependencies: Record<string, string> };

it('react-native-purchases stays on the last release CocoaPods can install', () => {
  expect(pkg.dependencies['react-native-purchases']).toBe('11.1.1');
});
