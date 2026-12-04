#!/usr/bin/env bash
# Android app on Cloud Build, step 2 of 3: the signed tester APK. Runs on eclipse-temurin:21-jdk; the Android SDK is
# installed here (command-line tools, platform 36, build-tools 36) because no maintained image pairs it with JDK 21.
set -euo pipefail
CODE=$(cat /workspace/.sales-version-code)

export ANDROID_HOME=/opt/android-sdk ANDROID_SDK_ROOT=/opt/android-sdk
export DEBIAN_FRONTEND=noninteractive
echo "== Android SDK"
apt-get update -qq && apt-get install -y -qq unzip curl >/dev/null
mkdir -p "$ANDROID_HOME/cmdline-tools"
curl -sSfL -o /tmp/cmdline.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip
unzip -q /tmp/cmdline.zip -d "$ANDROID_HOME/cmdline-tools" && mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
SDKM="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
# "yes" dies of SIGPIPE once sdkmanager stops reading, which pipefail would count as a failure (first Cloud Build,
# 13 Nov 2026: the step stopped here with no message). The licence check is the install below, which fails loudly.
(yes | "$SDKM" --licenses >/dev/null) || true
"$SDKM" --install "platforms;android-36" "build-tools;36.0.0" "platform-tools" >/dev/null

# The signing key, from Secret Manager. Never written into the repository; deleted when the build ends.
if [ -z "${ANDROID_KEYSTORE_B64:-}" ]; then echo "Secret android-keystore-b64 is empty; refusing to make an unsigned build." >&2; exit 1; fi
KS=$(mktemp /tmp/sales-XXXX.jks)
trap 'rm -f "$KS"' EXIT
printf '%s' "$ANDROID_KEYSTORE_B64" | base64 -d > "$KS"
export ANDROID_KEYSTORE_PATH="$KS" SALES_VERSION_CODE="$CODE" SALES_VERSION_NAME="1.0.$CODE"

echo "== Gradle build 1.0.$CODE"
cd /workspace/frontend/android
# The tester APK carries Firebase's self-updater (Play bundles must not; none is built here yet - Play waits on D-U-N-S).
./gradlew --no-daemon -q assembleRelease
APK=app/build/outputs/apk/release/app-release.apk
mkdir -p /workspace/out && cp "$APK" "/workspace/out/soulvai-sales-1.0.$CODE.apk"

# Proof of what was built: the version inside the APK and the key that signed it.
# Read the whole output, then take the line: "| head -1" would SIGPIPE the tool and pipefail would fail the step.
BADGING=$("$ANDROID_HOME/build-tools/36.0.0/aapt2" dump badging "$APK"); printf '%s\n' "$BADGING" | sed -n 1p
CERTS=$("$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --print-certs "$APK")
CERT=$(printf '%s\n' "$CERTS" | sed -n 's/.*certificate SHA-256 digest: //p' | sed -n 1p)
echo "Signed by certificate SHA-256 $CERT"
echo "$CERT" > /workspace/.sales-cert
# The fingerprint tablets already trust is pinned (_EXPECTED_CERT_SHA256 in cloudbuild-android.yaml): a build signed
# with any other key stops here and never reaches a tablet, where Android would refuse it as "App not installed".
if [ -z "${EXPECTED_CERT_SHA256:-}" ]; then echo "_EXPECTED_CERT_SHA256 is empty; refusing to send an unpinned build." >&2; exit 1; fi
if [ "$CERT" != "$EXPECTED_CERT_SHA256" ]; then
  echo "Signed with a different key than SoulvAI's key ($CERT, expected $EXPECTED_CERT_SHA256). Stopping." >&2
  exit 1
fi

# The Google Play bundle (.aab), only when asked for (_PLAY_BUNDLE=true; off by default so an ordinary merge builds
# exactly what it built before). Built WITHOUT: Play forbids an app that updates itself, and the
# app then uses Play's own in-app update (app/build.gradle). Same version code and the same signing key as the APK
# above, so a tablet on a tester build updates to the Play version in place. A failure here stops the whole build,
# the tester send included, so a bundle run is started by hand, not on a merge.
