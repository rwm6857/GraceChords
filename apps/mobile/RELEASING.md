# Releasing the mobile app

Run from `apps/mobile/`.

| Command | Use |
|---|---|
| `npm run release:ios` / `release:android` | Bump the marketing version, then `eas build --profile production --auto-submit`. **This ships a release.** |
| `npm run build:ios` / `build:android` | Production build with **no** bump — iterating inside an unreleased train (TestFlight, Play internal). |
| `npm run version:bump` | The bump alone (`--minor` / `--major` / `--dry-run`). |
| `npm run check:aab -- path/to/app.aab` | Verify an Android bundle before upload (DEX size, R8 metrics, 16 KB alignment). Exits non-zero on failure. |

Android submission needs a Play service-account JSON at
`apps/mobile/play-service-account.json` (gitignored; path in `eas.json` →
`submit.production.android`). The **first** upload of a new app must be made by
hand in the Play Console — `eas submit` can't create the listing.

## Versioning: two independent numbers
- **Build number** (`CFBundleVersion` / `versionCode`): `eas.json` sets
  `cli.appVersionSource: "remote"` with `autoIncrement: true`, so it lives on EAS
  servers. **Don't re-add `ios.buildNumber` to `app.json`** — EAS ignores it and a
  hardcoded value makes incrementing look broken.
- **Marketing version** (`expo.version`): never auto-increments (eas-cli rejects
  `autoIncrement: "version"` with a remote source). `scripts/bump-version.mjs`
  fills the gap by rewriting the single version line with a targeted regex —
  `app.json`'s hand-tuned compact arrays (`intentFilters`, `associatedDomains`)
  must not be reflowed by a `JSON.stringify` round-trip.
- Apple closes a train once that version is **released**; later builds need a
  strictly higher version or App Store Connect rejects them (`90186`, `90062`).
  Bump per release, not per build.

## iOS 27 migration and internal testing

The SDK 58 release uses the iOS 27.2 SDK and targets iOS 16.4 and later.
The shared native dependencies also require an Android Release build and
smoke test. The iOS build uses the pinned Xcode 27.2 EAS image. Prebuild
generates the scene delegate and launch screen from the Expo configuration.

- Confirm the version in App Store Connect before opening the train. Use
  `1.3.0` for the first SDK 58 binary and its app-version-based OTA runtime.
  Verify last-compatible-version availability for older devices in App Store
  Connect. Keep backend access compatible with the published 1.2.x app.
- From a committed candidate, run `eas build --platform ios --profile production`.
  Inspect the matching IPA for iOS SDK and minimum OS, scene manifest, launch
  storyboard, team and bundle ID, associated domains, Apple Sign In, and push
  entitlements. Record the source commit and EAS build ID.
- Upload that build explicitly with
  `eas submit --platform ios --profile production --id <build-id> --non-interactive`.
  Check TestFlight processing, internal group access, and a tester install.
  Use this flow for repeat candidates in the same train. Hold production OTA
  publishing and App Review submission for release sign-off.
- On a physical iOS 27 iPhone, test fresh install and in-place update from the
  published build with a test account. Check Apple and Google sign-in, cold
  auth-confirmation and password-reset links, cold and warm song/setlist/share
  links, reminder taps, background session refresh, gestures, picker, and PDF
  export. Run tuner → pitch pipe → metronome and compare 120 BPM for 60 seconds
  against a reference. Verify tab navigation on an older supported iPhone and
  one-, two-, and three-column charts on iPad.

### iPhone Duo and App Store screenshots

Use Device Hub with the Duo runtime. Check outer and inner displays, partially
folded poses, rotation, and narrow app windows. Check vertical bars, safe areas,
sheet actions, chart reflow, and whether the current song, setlist edits, and
reader position survive resize. Xcode 27.2 can return black Duo captures for
several minutes after boot. Confirm the active display and retry after it settles.

Capture Song Viewer, Setlists, and Performer from one populated demo account.
Use the same song, set, screen order, and appearance across devices. Export at
native resolution in opaque PNG or JPEG. In portrait, use 1320 × 2868 for the
large iPhone slot (iPhone 18 Pro Max), 2064 × 2752 for 13-inch iPad Pro,
1398 × 2034 for Duo outer, and 2007 × 2853 for Duo inner. The optional medium
iPhone slot accepts 1206 × 2622 from iPhone 18 Pro. Landscape reverses the
dimensions. Verify the slots and previews in App Store Connect before review.

## Android R8 (minify + resource shrinking)
`app.json` → `expo-build-properties` → `android` enables
`enableMinifyInReleaseBuilds` and `enableShrinkResourcesInReleaseBuilds`. Google
Play requires ≥25% DEX optimization from **1 Feb 2027** once uncompressed DEX
reaches 10MB, and the Expo template defaults minify to off.

- **Don't add keep rules speculatively.** `expo`, `expo-modules-core`,
  `react-native-reanimated`, `react-native-worklets` and `react-native-audio-api`
  ship `consumerProguardFiles`; `@supabase/supabase-js` is JS in Hermes (no DEX);
  `modules/differentiate-without-color` is Apple-only. Add a rule only when a
  **release** build breaks, with a comment saying what broke.
- The default rules keep `SourceFile`/`LineNumberTable` so crashes retrace.
- R8 breakage is runtime-only. Smoke-test a production build across: both native
  sign-ins and email/password, viewer + transpose, setlist autosave, PDF/PNG export
  and the share sheet, Telegram push, the Daily Word reader and an offline
  download, reminder notifications, tuner, metronome, pitch pipe, and deep links.
- **Don't upload a mapping file by hand.** AGP embeds it in the AAB and Play
  rejects a manual upload when one is embedded (only APKs need `mapping.txt`).
  `r8.json` in the bundle is optimization metrics, not a mapping.
- **Native debug symbols** are set by `plugins/withNativeDebugSymbols.js`
  (`SYMBOL_TABLE`) — nothing else exposes that option.
- **16 KB page alignment** (required from 1 Feb 2027) needs no config on SDK 55;
  `check:aab` is the proof.
- **Baseline Profile:** `plugins/withBaselineProfile.js` ships
  `android-profile/baseline-prof.txt`; record it on a device **after** R8 (see
  `android-profile/README.md`).
- `plugins/withFoojayFix.js` disables Gradle JDK auto-download, so R8 runs on the
  Expo-provisioned JDK. A future AGP bump that wants a newer JDK fails there first.
