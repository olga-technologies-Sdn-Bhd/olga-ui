# Ol-ga mobile app (olga-ui)

Ol-ga helps professionals meet the right people at events. Members set what they are looking for, **Go Live** at an event to be matched with people there, send a **Commit** to meet, chat once both accept, and grow their **Social Capital Index (SCI)**: the 150 people who matter most to their goals.

This repo is the iOS and Android app, built with **React Native CLI** (not Expo). It talks to:

- **Olga.Core**: members, events, venues, Go Live, Commits, chat, invitations, the Updates feed (.NET on Azure Container Apps)
- **olga-nlp-api**: intents, matching and SCI scores
- **Email** uses native Entra codes. Apple and Google sign in directly.
- **Twilio Verify** (through Core): phone number codes
- **Firebase**: Analytics, Crashlytics and App Distribution (dev builds)

----

## Contents

1. [Where things stand](#where-things-stand)
2. [Architecture](#architecture)
3. [Environments](#environments-read-this-first)
4. [Run the app](#run-the-app)
5. [Before you push](#before-you-push)
6. [Release: Firebase App Distribution (Android dev)](#release-firebase-app-distribution-android-dev)
7. [Release: TestFlight (iOS)](#release-testflight-ios)
8. [Release: production](#release-production)
9. [What's next](#whats-next)
10. [Troubleshooting](#troubleshooting)

---

## Where things stand

As of 18 Dec 2026. `develop` is build **19** (`versionCode` / `CURRENT_PROJECT_VERSION`).

**Built and running on dev servers**

| Area | What works |
| --- | --- |
| Sign up and sign in | In-app email and phone codes, direct Apple and Google sign-in, required new-account profile setup that resumes on the same device, optional contact import |
| Home | Social Capital card, Updates from `GET /v1/me/updates` (Commits waiting, new connections, events), Ol-ga places, This week |
| Network | SCI ring and list, person page with private notes and next step, contact import (phone, Google), invitations by link and QR |
| Go Live | Live at an event or Anywhere, matches with fit %, filters, Commits left, Extend and End live session, nearby (Bluetooth) |
| Events | Events list, event page with description, Who's going, register, check-in by QR, Places from `GET /v1/venues` with venue photos, hosting (create, invite, manage guests) |
| Chat | Messages and Commit requests, realtime (SignalR), read ticks, attachments and voice, offline outbox |
| Account | Profile, who can see me, blocked people, download my data, delete account, theme |

**Still on the phone or a preview (no backend yet)**

- Ask Ol-ga replies are canned (the agent needs a chat model from the NLP side).
- Contact notes, next steps and "Not yet" on "Did you meet…?" are saved on the phone only.
- Updates have no read state ("N new" is counted on the phone).
- If a server has no `/v1/venues` or `/v1/me/updates` yet, the app falls back to sample places and the on-phone Updates list.

The full screen-by-screen status, with screenshots and the backend work list, is in the team doc "Ol-ga app end to end: screens, data and backend work".

---

## Architecture

```
            ┌──────────────────────── App.tsx ────────────────────────┐
            │ Providers: Auth → Prefs → Events → Live → Nearby →       │
            │   Offline chat → Chat realtime (+ Theme, ErrorBoundary) │
            │ Navigation: RootNavigator → AuthStack | MainTabs        │
            └─────────────────────────────────────────────────────────┘
   MainTabs (GlassTabBar): Home · Network · Go Live · Events · Chat, each its own stack
                                   │
                 screens/* ── components/* (shared UI, theme/*)
                                   │
          context/* (app state)  +  sci/, events/, chat/, nearby/ (feature logic)
                                   │
        api/client.ts (fetch, retries, ETag, idempotency keys, errors)
           ├── api/core.ts      → Olga.Core   (X-Member-Id on dev, Bearer token on prod)
           ├── api/nlp.ts       → olga-nlp-api
           └── api/offlineCache.ts (last good answers, encrypted keychain)
                                   │
        auth/* → in-app codes, Apple and Google → Core member session
        chat/* → SignalR realtime, per-device keys, outboxes
        bluetooth/* + nearby/* → BLE discovery and nearby Commits
```
            ┌──────────────────────── App.tsx ────────────────────────┐
            │ Providers: Auth → Prefs → Events → Live → Nearby →       │
            │   Offline chat → Chat realtime (+ Theme, ErrorBoundary) │
            │ Navigation: RootNavigator → AuthStack | MainTabs        │
            └─────────────────────────────────────────────────────────┘
   MainTabs (GlassTabBar): Home · Network · Go Live · Events · Chat, each its own stack
                                   │
                 screens/* ── components/* (shared UI, theme/*)
                                   │
          context/* (app state)  +  sci/, events/, chat/, nearby/ (feature logic)
                                   │
        api/client.ts (fetch, retries, ETag, idempotency keys, errors)
           ├── api/core.ts      → Olga.Core   (Core-issued member bearer session in every environment)
           ├── api/nlp.ts       → olga-nlp-api
           └── api/offlineCache.ts (last good answers, encrypted keychain)
                                   │
        auth/* → in-app codes, Apple and Google → Core member session
        chat/* → SignalR realtime, per-device keys, outboxes
        bluetooth/* + nearby/* → BLE discovery and nearby Commits
```

**Folders in `src/`**

| Folder | What's in it |
| --- | --- |
| `api/` | One client per backend, request/response types (`types.ts`), offline cache, venue photos, warm-up for sleeping dev containers |
| `auth/` | Native email codes, direct provider verification, secure member session and profile drafts |
| `config/` | `env.ts` and `environments/dev.ts`, `prod.ts`, `local.ts`: URLs and public IDs only, no secrets |
| `context/` | App-wide state as React contexts: Auth, Prefs (per-member settings in the keychain), Events, Live (Go Live session), Nearby, Invitations, chat realtime and offline |
| `navigation/` | Root and tab navigators, one stack per tab, deep links (invites, events), `returnToTab.ts` (back returns to the tab you came from) |
| `screens/` | One folder per area: `auth`, `onboarding`, `home`, `sci` (Network), `golive`, `events`, `places`, `chat`, `commits`, `profile` |
| `components/` | Shared UI: `Screen` (safe areas, tab-bar padding, pull to refresh), buttons, sheets, avatars, chat bubbles, Go Live disc and radar |
| `sci/` | Social Capital Index logic: intents, contacts and Google import, invitations, layers, scores |
| `events/` | Hosting, guest invitations, seats, change and cancel notices, check-in codes |
| `chat/` | Message store, text and attachment outboxes, receipts, voice notes, Bluetooth chat encryption (X25519 + XChaCha20-Poly1305) |
| `bluetooth/`, `nearby/` | BLE discovery (same service on Android and iOS), nearby cards and scoring |
| `analytics/`, `errors/` | Firebase Analytics taps, Crashlytics, error boundary |
| `theme/` | Colours (light/dark), typography |

**Rules the code follows**

- No mock data where a real API exists. When the backend ships an API, the app switches to it straight away; a sample stays only as a fallback for servers that don't have it yet.
- Screens use `<Screen>` from `components/Screen.tsx`. It adds the bottom space for the tab bar; don't override `paddingBottom` in a tab screen's `contentStyle`, or the last items hide under the tab bar.
- Setters from `usePrefs()` are stable between renders; keep it that way, or effects that list them in their dependencies re-run after every save.
- Secrets never go in the repo. Tokens live only in the Keychain / Keystore.
- Every change must work on iPhone and Android. Flag any `pod install` or `Info.plist` change in the PR.

**Stack:** React Native 0.87, React 19, TypeScript 6, React Navigation 7, Hermes, SignalR, react-native-keychain, Firebase (Analytics, Crashlytics), Jest.

---

## Environments (read this first)

Which backend a build uses is set by the `OLGA_ENV` variable when the app is bundled. You never edit code to switch.

| `OLGA_ENV` | Backend and sign-in | Who uses it |
| --- | --- | --- |
| `dev` (default) | Shared Azure dev APIs and the dev Entra tenant. Redirect `olga-dev://auth` | **Everyone, for all development and testing** |
| `prod` | Production APIs and the "OLGA Connect Production" Entra tenant. Redirect `olga://auth` | iOS Release builds (always), Android release via `OLGA_ENV=prod`, and production checks |
| `local` | Olga.Core and olga-nlp-api on your own machine, dev Entra tenant | Backend developers only |

How it works:

**Folders in `src/`**

| Folder | What's in it |
| --- | --- |
| `api/` | One client per backend, request/response types (`types.ts`), offline cache, venue photos, warm-up for sleeping dev containers |
| `auth/` | Native email codes, direct provider verification, secure member session and profile drafts |
| `config/` | `env.ts` and `environments/dev.ts`, `prod.ts`, `local.ts`: URLs and public IDs only, no secrets |
| `context/` | App-wide state as React contexts: Auth, Prefs (per-member settings in the keychain), Events, Live (Go Live session), Nearby, Invitations, chat realtime and offline |
| `navigation/` | Root and tab navigators, one stack per tab, deep links (invites, events), `returnToTab.ts` (back returns to the tab you came from) |
| `screens/` | One folder per area: `auth`, `onboarding`, `home`, `sci` (Network), `golive`, `events`, `places`, `chat`, `commits`, `profile` |
| `components/` | Shared UI: `Screen` (safe areas, tab-bar padding, pull to refresh), buttons, sheets, avatars, chat bubbles, Go Live disc and radar |
| `sci/` | Social Capital Index logic: intents, contacts and Google import, invitations, layers, scores |
| `events/` | Hosting, guest invitations, seats, change and cancel notices, check-in codes |
| `chat/` | Message store, text and attachment outboxes, receipts, voice notes, Bluetooth chat encryption (X25519 + XChaCha20-Poly1305) |
| `bluetooth/`, `nearby/` | BLE discovery (same service on Android and iOS), nearby cards and scoring |
| `analytics/`, `errors/` | Firebase Analytics taps, Crashlytics, error boundary |
| `theme/` | Colours (light/dark), typography |

**Rules the code follows**

- No mock data where a real API exists. When the backend ships an API, the app switches to it straight away; a sample stays only as a fallback for servers that don't have it yet.
- Screens use `<Screen>` from `components/Screen.tsx`. It adds the bottom space for the tab bar; don't override `paddingBottom` in a tab screen's `contentStyle`, or the last items hide under the tab bar.
- Setters from `usePrefs()` are stable between renders; keep it that way, or effects that list them in their dependencies re-run after every save.
- Secrets never go in the repo. Tokens live only in the Keychain / Keystore.
- Every change must work on iPhone and Android. Flag any `pod install` or `Info.plist` change in the PR.

**Stack:** React Native 0.87, React 19, TypeScript 6, React Navigation 7, Hermes, SignalR, react-native-keychain, Firebase (Analytics, Crashlytics), Jest.

---

## Environments (read this first)

Which backend a build uses is set by the `OLGA_ENV` variable when the app is bundled. You never edit code to switch.

| `OLGA_ENV` | Backend and sign-in | Who uses it |
| --- | --- | --- |
| `dev` (default) | Shared Azure dev APIs and the dev Entra tenant. Redirect `olga-dev://auth` | **Everyone, for all development and testing** |
| `prod` | Production APIs and the "OLGA Connect Production" Entra tenant. Redirect `olga://auth` | iOS Release builds (always), Android release via `OLGA_ENV=prod`, and production checks |
| `local` | Olga.Core and olga-nlp-api on your own machine, dev Entra tenant | Backend developers only |

How it works:

- Each environment's values live in one file: `src/config/environments/dev.ts`, `prod.ts`, `local.ts`. They hold public identifiers only. Never add a secret, key or token.
- Metro swaps `src/config/environments/selected.ts` for the chosen file (`metro.config.js`), so a bundle holds one environment's values. A production bundle has no dev URL or dev sign-in value in it.
- The app fails on start if a URL or sign-in value is missing. Nothing falls back to another environment.
- Android reads the same variable for the sign-in redirect scheme (`android/app/build.gradle`). **A release build fails unless `OLGA_ENV` is set.**
- Saved sessions are kept per environment, so a dev sign-in is never used by a production build.
- **Account → Environment** shows which one the running app uses.

**Dev and prod install side by side.** Each has its own app ID, launcher name, login and saved data.

| | Dev | Prod |
| --- | --- | --- |
| iOS bundle ID | `com.olga.dev.connect` ("Ol-ga Dev") | `com.olga.connect` ("Ol-ga") |
| Android app ID | `com.olga.connect.dev` ("Ol-ga Dev") | `com.olga.connect` ("Ol-ga") |
| Run on a device | `npm run ios:dev`, `npm run android:dev` | `npm run ios:prod`, `npm run android:prod` |

Dev and production use the Core member bearer session for authenticated member requests.

---

## Run the app

First time: follow React Native's [Set Up Your Environment](https://reactnative.dev/docs/set-up-your-environment) (Node, JDK 17, Android SDK, Xcode, CocoaPods).

1. `npm install`
2. iOS only, first time or after native dependency changes: `bundle install`, then `cd ios && bundle exec pod install`
3. Run on dev. One command starts Metro for dev, builds and launches the app:
   - Android phone (USB) or emulator: `npm run android:dev`
   - iPhone or simulator: `npm run ios:dev` (add `-- --device "My iPhone"` or `-- --simulator "iPhone 17"` to pick one)
4. On a physical Android phone, if the app can't load the bundle, run `adb reverse tcp:8081 tcp:8081`.
5. If Metro is already running on port 8081, stop it first. The command refuses to start, so a dev app never gets a production bundle.
6. Sign in, then open **Account** (tap your avatar). The **Environment** row should say `dev`.

To try a release-like build on an Android phone without Metro:

```sh
cd android
OLGA_ENV=dev OLGA_UPLOAD_KEY_PROPERTIES=<path to upload-key.properties> \
  ./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a
adb install -r app/build/outputs/apk/release/app-release.apk
```

**Backend developers (`local`):** start Metro with `OLGA_ENV=local` and run the APIs locally: Olga.Core with `dotnet run --project src/Olga.Core.Api` (port 5000) and olga-nlp-api (port 5080). On a physical phone also run `adb reverse tcp:5000 tcp:5000` and `adb reverse tcp:5080 tcp:5080`; on an emulator set `LOCAL_HOST = '10.0.2.2'` in `src/config/environments/local.ts`. Local sign-in still uses the dev Entra tenant. `local` can't be used in a release build.

---

## Before you push

```sh
npx tsc --noEmit   # types
npm run lint       # ESLint
npm test           # Jest
```

Then run it on a real phone against dev and click through what you changed (including back navigation and scrolling to the bottom of lists).

**Git:** `main` is the release branch: never push to it directly. `develop` is the integration branch. Branch off `develop` (`feature/...`, `fix/...`), open a PR into `develop`, and merge only after review. Don't commit `android/gradlew` mode changes or `Gemfile.lock`.

---

## Release: Firebase App Distribution (Android dev)

Dev builds for testers go out through Firebase App Distribution (project `olga-dev`, app `com.olga.connect.dev`, group `olga-dev-testers`).

**One-time setup**

- `npm install -g firebase-tools`, then `firebase login` with an account that has access to `olga-dev`.
- The Play upload key (`upload-key.properties` and its keystore) from the team's secure store. **Never commit it or send it by chat or email.**
- The script lives outside the repo, next to the key: `deploy/android/deploy-dev-firebase.sh`.

**Each release**

1. Raise the build number on both platforms to the same number:
   - Android: `versionCode` in `android/app/build.gradle`
   - iOS: `CURRENT_PROJECT_VERSION` in `ios/OlgaMobile.xcodeproj/project.pbxproj` (all configurations)
2. Commit the bump on `develop` through a PR.
3. Run:

```sh
deploy/android/deploy-dev-firebase.sh --notes "What changed"   # build, check, upload, notify testers
deploy/android/deploy-dev-firebase.sh --dry-run                # build and check only
deploy/android/deploy-dev-firebase.sh --skip-build --notes "…" # upload the APK already built
deploy/android/deploy-dev-firebase.sh --groups a,b --notes "…" # other tester groups
```

What the script checks before it uploads:

- the build number is higher than the last one sent
- the APK is `com.olga.connect.dev` with the expected version
- it is signed with the upload key
- the bundle contains the dev server address and **not** the production one

It keeps a copy of each APK and its crash mapping file in `deploy/android/builds/`.

<details>
<summary>The script (<code>deploy-dev-firebase.sh</code>)</summary>

```bash
#!/bin/bash
# Builds Ol-ga Dev (Android) and sends it to testers with Firebase App Distribution.
#
#   ./deploy-dev-firebase.sh --notes "What changed"       build, check, upload, notify testers
#   ./deploy-dev-firebase.sh --dry-run                    build and check only, no upload
#   ./deploy-dev-firebase.sh --skip-build --notes "..."   check and upload the APK already built
#   --groups a,b                                          other tester groups (default olga-dev-testers)
#
# Before running: raise versionCode in mobile/olga-ui/android/app/build.gradle.
# Needs: firebase login (once), the Play upload key in deploy/android/upload-key.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../mobile/olga-ui" && pwd)"
BUILDS="${OLGA_BUILDS_DIR:-$HERE/builds}"
KEY_PROPS="$HERE/upload-key/upload-key.properties"
OUT="$REPO/android/app/build/outputs"
APK="$OUT/apk/release/app-release.apk"

PROJECT="olga-dev"
APP_ID="1:296740301864:android:b4196a74193ddd0a06991d"
PACKAGE="com.olga.connect.dev"
SIGNER="70a8760c45b3a75651d5749948f1ae0f58e9443cf6dd058a8682d5b9e607b460"
DEV_HOST="olga-core-api-dev"
PROD_HOST="olga-core-api-prod"

GROUPS_TO="olga-dev-testers"; NOTES=""; DRY=0; BUILD=1
fail() { echo "STOPPED: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
  case "$1" in
    --notes)  [ $# -ge 2 ] || fail "--notes needs a value"; NOTES="$2"; shift 2 ;;
    --groups) [ $# -ge 2 ] || fail "--groups needs a value"; GROUPS_TO="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --skip-build) BUILD=0; shift ;;
    *) fail "unknown option $1" ;;
  esac
done

# 1) Checks before a long build
[ -f "$KEY_PROPS" ] || fail "upload key not found: $KEY_PROPS"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
TOOLS="$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)"
[ -x "$TOOLS/aapt2" ] || fail "Android build-tools not found in $SDK"
GRADLE_FILE="$REPO/android/app/build.gradle"
CODE="$(sed -nE 's/^[[:space:]]*versionCode ([0-9]+).*/\1/p' "$GRADLE_FILE")"
NAME="$(sed -nE 's/^[[:space:]]*versionName "([^"]+)".*/\1/p' "$GRADLE_FILE")"
[ -n "$CODE" ] && [ -n "$NAME" ] || fail "could not read the version from build.gradle"
LAST="$(ls "$BUILDS" 2>/dev/null | sed -nE 's/.*\(([0-9]+)\)-dev\.apk$/\1/p' | sort -n | tail -1)"
[ "$CODE" -gt "${LAST:-0}" ] || fail "build $CODE is not higher than the last dev build sent ($LAST). Raise versionCode first."
if [ "$DRY" = 0 ]; then
  [ -n "$NOTES" ] || fail "add --notes \"What changed\""
  command -v firebase >/dev/null || fail "firebase tool not installed (npm install -g firebase-tools)"
  # Read it all first: grep -q on the pipe can stop firebase early, which counts as a failure.
  APPS="$(firebase apps:list ANDROID --project "$PROJECT" 2>/dev/null || true)"
  case "$APPS" in *"$APP_ID"*) ;; *) fail "no access to $PROJECT. Run: firebase login" ;; esac
fi
BRANCH="$(git -C "$REPO" rev-parse --abbrev-ref HEAD)"; COMMIT="$(git -C "$REPO" rev-parse --short HEAD)"
echo "Ol-ga Dev $NAME ($CODE) from $BRANCH $COMMIT"
CHANGES="$(git -C "$REPO" status --porcelain)"
[ -z "$CHANGES" ] || printf 'Note: uncommitted changes in the repo:\n%s\n' "$CHANGES"

# 2) Build
if [ "$BUILD" = 1 ]; then
  echo "Building (several minutes)..."
  ( cd "$REPO/android" && OLGA_ENV=dev OLGA_UPLOAD_KEY_PROPERTIES="$KEY_PROPS" sh ./gradlew app:assembleRelease --console=plain -q )
fi
[ -f "$APK" ] || fail "no APK at $APK"

# 3) Check the APK itself
BADGE="$("$TOOLS/aapt2" dump badging "$APK" | sed -n 1p)"
case "$BADGE" in *"name='$PACKAGE' versionCode='$CODE' versionName='$NAME'"*) ;; *) fail "wrong app or version in the APK: $BADGE" ;; esac
CERTS="$("$TOOLS/apksigner" verify --print-certs "$APK")"
case "$CERTS" in *"$SIGNER"*) ;; *) false ;; esac || fail "the APK is not signed with the upload key"
JS="$(mktemp)"; trap 'rm -f "$JS"' EXIT
unzip -p "$APK" assets/index.android.bundle > "$JS"
grep -aq "$DEV_HOST" "$JS" || fail "the dev server address is not in the app"
if grep -aq "$PROD_HOST" "$JS"; then fail "the production server address is in the app"; fi
echo "Checked: $PACKAGE $NAME ($CODE), upload key, dev servers only"
if [ "$DRY" = 1 ]; then echo "Dry run: nothing uploaded. APK: $APK"; exit 0; fi

# 4) Upload and notify testers
firebase appdistribution:distribute "$APK" --project "$PROJECT" --app "$APP_ID" --groups "$GROUPS_TO" \
  --release-notes "Dev build $NAME ($CODE), $COMMIT
$NOTES"

# 5) Keep the APK and its crash mapping file. The saved APK also marks this number as used.
mkdir -p "$BUILDS"
cp "$APK" "$BUILDS/olga-$NAME-($CODE)-dev.apk"
[ ! -f "$OUT/mapping/release/mapping.txt" ] || cp "$OUT/mapping/release/mapping.txt" "$BUILDS/olga-$NAME-($CODE)-dev-mapping.txt"
echo "DONE: Ol-ga Dev $NAME ($CODE) sent to $GROUPS_TO"
```

</details>

Testers get an email from Firebase; the release is listed at console.firebase.google.com → `olga-dev` → App Distribution.

---

## Release: TestFlight (iOS)

Needs a Mac with Xcode, signed in (Xcode → Settings → Accounts) to an Apple ID in the Olga team (`Y3X4KPFWM9`). The dev app is "Ol-ga Dev" (`com.olga.dev.connect`) in App Store Connect.

**Option A: Xcode Organizer**

1. Raise `CURRENT_PROJECT_VERSION` (same number as Android's `versionCode`).
2. `npm run ios:archive:dev` (or `ios:archive:prod` for the production app). It archives and opens the Organizer.
3. Organizer → **Distribute App → App Store Connect → Upload**.

**Option B: from the terminal (what we use for dev builds)**

Save these two files once (anywhere outside the repo, for example next to the deploy folder):

`ExportOptions-dev.plist` (makes an `.ipa` to keep)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>export</string>
<key>teamID</key><string>Y3X4KPFWM9</string>
<key>signingStyle</key><string>automatic</string>
<key>manageAppVersionAndBuildNumber</key><false/>
<key>uploadSymbols</key><true/>
</dict></plist>
```

`UploadOptions-dev.plist` (sends it to TestFlight): the same file with `destination` set to `upload`.

Then, from `mobile/olga-ui`:

```sh
N=20                                    # the build number you just set
OUT=~/olga-ios-builds; mkdir -p "$OUT"
A="$OUT/olga-$N.xcarchive"

# 1) Archive the dev app (unsigned; signing happens at export)
xcodebuild -workspace ios/OlgaMobile.xcworkspace -scheme "OlgaMobile Dev" \
  -configuration Release-Dev -destination generic/platform=iOS \
  -archivePath "$A" CODE_SIGNING_ALLOWED=NO archive -quiet

# 2) Export an .ipa to keep
xcodebuild -exportArchive -archivePath "$A" \
  -exportOptionsPlist ExportOptions-dev.plist -exportPath "$OUT/ipa-$N" -allowProvisioningUpdates

# 3) Upload to TestFlight
xcodebuild -exportArchive -archivePath "$A" \
  -exportOptionsPlist UploadOptions-dev.plist -exportPath "$OUT/upload-$N" -allowProvisioningUpdates
```

- Step 3 prints `Upload succeeded`. Apple then processes the build for 5 to 15 minutes before it appears in TestFlight.
- "Upload Symbols Failed … React.framework" is a known warning and doesn't block the upload.
- `-allowProvisioningUpdates` lets Xcode use (and if needed create) the team's App Store profile for signing. The run commands (`ios:dev`, `ios:prod`) never do this; only the export does.
- On a slow connection the upload can take several minutes.

TestFlight: App Store Connect → Apps → Ol-ga Dev → TestFlight.

---

## Release: production

Production data is real. Use a production build only for release and agreed production checks.

**Android (Play Store)**

| Goal | Command |
| --- | --- |
| Release bundle (AAB) | `npm run build:android:prod` |

This sets `OLGA_ENV=prod`. The bundle is signed with the Play upload key when `OLGA_UPLOAD_KEY_PROPERTIES` is set (required). Raise `versionCode` first: Play rejects a number it has already seen. Use **Play App Signing**: Google holds the app signing key; we upload with the upload key.

**iOS (App Store)**

| Scheme | Archives with | App | Profile |
| --- | --- | --- | --- |
| `OlgaMobile` | `Release` | `com.olga.connect`, prod servers | `Olga-Prod` |
| `OlgaMobile Dev` | `Release-Dev` | `com.olga.dev.connect` ("Ol-ga Dev"), dev servers | `Olga-Dev-AppStore` |

- `npm run ios:archive:prod`, then upload from the Organizer (or Option B above with the `OlgaMobile` scheme and `Release` configuration).
- `ios/.xcode.env` sets `OLGA_ENV` from the configuration's `OLGA_BUNDLE_ENV` build setting.
- Release signing uses the Apple Distribution certificate and the `Olga-Prod` App Store profile (team `Y3X4KPFWM9`). Import the shared `.p12` and install the profile first.
- **No automatic changes to the Apple account from run commands.** `ios:dev` and `ios:prod` never pass `-allowProvisioningUpdates`; set `OLGA_IOS_ALLOW_PROVISIONING=1` to opt in. Pressing Run in Xcode on a real device does allow it.
- **Signing with another team** (your own Apple ID on a personal phone): `OLGA_IOS_TEAM=<team id> OLGA_IOS_BUNDLE_ID=<id> npm run ios:dev`. Nothing is committed.

**Sign-in in production**

- Email and phone codes stay in the app. A redirect-only email challenge shows a retry or another method.
- iOS uses Apple AuthenticationServices and Google Sign-In. Android uses Google Credential Manager and an Apple authorization page that returns through Core.
- Existing members who choose signup must select Sign in before continuing. New members confirm their name and terms, then can complete their profile later from Home.
- Profile → Delete account offers data export, confirmation and fresh ownership verification. A private receipt supports recovery after a lost response.
- Use Core with migration 032 and follow the Infra repository’s `docs/NATIVE_AUTH_RELEASE.md` before releasing a build.

**Check before a release**

```
GET <core>/health  -> 200      GET <core>/ready  -> 200
GET <nlp>/health   -> 200      GET <nlp>/ready   -> 200
```

The production URLs are in `src/config/environments/prod.ts`.

---

## What's next

**App (this repo)**

- Save contact notes, next steps and "Not yet" to the server once Core has an API for them.
- Send the setup answers (company, industry, looking for) to the profile.
- Reserve a seat and pay, Ol-go (member hosting extras), Meeting planned and Meeting verified screens.
- Real Ask Ol-ga replies once the agent API exists.
- Read state for Updates once the feed stores it.
- Production builds: Google sign-in client IDs for prod, then App Store and Play listings.

**Needs the backend first**

| Item | Who |
| --- | --- |
| Read state for Updates (store "seen" per update) | DB owner, then Core |
| Contact notes and "Not yet" on the server | Core (+ DB if a new table) |
| Payments for seats (provider, orders, webhooks) | DB + Core + Infra |
| Ask Ol-ga agent (chat model on Azure) | NLP / Infra |
| Google verification for the contacts scope, so any Google account can import (today only test users listed in the `olga-dev` Google Cloud project can) | Google Cloud project owner |

The live work list, with owners and status, is in the team doc "Ol-ga app end to end".

---

## Troubleshooting

- **First load is slow or times out:** the dev containers sleep when idle; the first call can take up to a minute. Pull to refresh.
- **Android phone can't load the bundle:** `adb reverse tcp:8081 tcp:8081`.
- **"Access blocked: Ol-ga has not completed the Google verification process":** the Google account isn't a test user. Add it in Google Cloud → `olga-dev` → APIs & Services → OAuth consent screen → Audience → Test users.
- **App feels frozen after opening a screen:** check CPU with `adb shell top -p $(adb shell pidof com.olga.connect.dev)`. Constant high CPU usually means an effect re-running in a loop; `adb logcat | grep RNKeychainManager` shows if it is saving settings over and over.
- **iOS build fails after pulling:** `cd ios && bundle exec pod install`, then build again.
- More: React Native's [Troubleshooting](https://reactnative.dev/docs/troubleshooting) page.
