#!/bin/sh
# Xcode build phase: crash reports (Firebase Crashlytics).
#
# Puts the Firebase settings for this bundle ID into the app and, for a release
# build on a phone, sends Crashlytics the symbols that turn addresses in a crash
# report into file names and lines. A bundle ID with no GoogleService-Info-*.plist
# here is built as before, without crash reports. To add production: register
# com.olga.connect in Firebase and save its file here as GoogleService-Info-prod.plist.
set -e

APP="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}"
rm -f "${APP}/GoogleService-Info.plist"

for FILE in "${SRCROOT}"/Firebase/GoogleService-Info-*.plist; do
  [ -f "$FILE" ] || continue
  ID="$(/usr/libexec/PlistBuddy -c 'Print :BUNDLE_ID' "$FILE")"
  if [ "$ID" = "$PRODUCT_BUNDLE_IDENTIFIER" ]; then
    cp "$FILE" "${APP}/GoogleService-Info.plist"
    echo "Crash reports on for $ID"
    case "$CONFIGURATION" in
      Release*)
        # No network, for example: the app still builds, only the names are missing.
        [ "$PLATFORM_NAME" != iphoneos ] || "${PODS_ROOT}/FirebaseCrashlytics/run" || echo "warning: could not send crash symbols to Crashlytics"
        ;;
    esac
    exit 0
  fi
done
echo "note: $PRODUCT_BUNDLE_IDENTIFIER is not registered in Firebase: no crash reports in this build"
