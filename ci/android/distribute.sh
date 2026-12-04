#!/usr/bin/env bash
# Android app on Cloud Build, step 3 of 3: send the APK to the testers through Firebase App Distribution. Runs on the
# cloud-sdk image. It acts as accura-app-distribution (role: Firebase App Distribution Admin only), impersonated by
# this build's account with a 10-minute token, and calls the App Distribution REST API directly.
#
# Not firebase-tools: it ignores a passed access token and signs in with the machine's own account, which has no
# Firebase role (the first Cloud Build run, 13 Nov 2026, got HTTP 403 "The caller does not have permission").
set -euo pipefail
CODE=$(cat /workspace/.sales-version-code)
APK="/workspace/out/soulvai-sales-1.0.$CODE.apk"
if [ "${DISTRIBUTE:-true}" != "true" ]; then
  echo "Dry run (_DISTRIBUTE=$DISTRIBUTE): built and checked 1.0.$CODE, sent to nobody."
  exit 0
fi

APP="${FIREBASE_APP:?_FIREBASE_APP is empty: create the Firebase Android app for ai.soulvai.sales first}"
API=https://firebaseappdistribution.googleapis.com
TOKEN=$(gcloud auth print-access-token --impersonate-service-account="$DIST_ACCOUNT" --lifetime=600)
AUTH="Authorization: Bearer $TOKEN"
# The slim cloud-sdk image has no python3 on PATH (13 Nov 2026 run: "python3: command not found"); use gcloud's
# bundled one, else install it.
PY=$(command -v python3 || ls /usr/lib/google-cloud-sdk/platform/bundledpythonunix/bin/python3 2>/dev/null || true)
if [ -z "$PY" ]; then apt-get update -qq >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-minimal >/dev/null; PY=$(command -v python3); fi
"$PY" -c 'import json' || { echo "No usable python3 for reading Firebase's replies." >&2; exit 1; }
json() { "$PY" -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }

echo "== Uploading 1.0.$CODE (python: $PY)"
OP=$(curl -sS --fail-with-body -X POST -H "$AUTH" -H "X-Goog-Upload-Protocol: raw" \
  -H "X-Goog-Upload-File-Name: soulvai-sales-1.0.$CODE.apk" -H "Content-Type: application/octet-stream" \
  --data-binary "@$APK" "$API/upload/v1/$APP/releases:upload" | json 'd["name"]')
RELEASE=""
for i in $(seq 60); do
  R=$(curl -sS --fail-with-body -H "$AUTH" "$API/v1/$OP")
  if [ "$(printf '%s' "$R" | json 'd.get("done", False)')" = "True" ]; then
    printf '%s' "$R" | json '"error: "+str(d["error"]) if "error" in d else d["response"]["result"]'
    RELEASE=$(printf '%s' "$R" | json 'd["response"]["release"]["name"]')
    break
  fi
  sleep 5
done
[ -n "$RELEASE" ] || { echo "Firebase did not finish processing the upload in 5 minutes." >&2; exit 1; }
echo "Release $RELEASE"

TITLE=$(git -C /workspace log -1 --format=%s 2>/dev/null || true)
NOTES=$("$PY" -c 'import json,sys; print(json.dumps({"releaseNotes":{"text":sys.argv[1]}}))' "SoulvAI Sales 1.0.$CODE - ${TITLE:-build ${SHORT_SHA:-}}")
curl -sS --fail-with-body -X PATCH -H "$AUTH" -H "Content-Type: application/json" -d "$NOTES" \
  "$API/v1/$RELEASE?updateMask=release_notes.text" >/dev/null
curl -sS --fail-with-body -X POST -H "$AUTH" -H "Content-Type: application/json" -d "{\"testerEmails\":$TESTERS}" \
  "$API/v1/$RELEASE:distribute" >/dev/null
echo "Sent 1.0.$CODE to the testers."
