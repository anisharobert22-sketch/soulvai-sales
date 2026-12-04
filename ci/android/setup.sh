#!/usr/bin/env bash
# One-time setup for the SoulvAI Sales Android build, then the first build.
# Run in Cloud Shell from the repo root as a project owner. Safe to run again.
set -euo pipefail
P=cs-project-uet785ew; NP=cs-project-pynpebhm
SA=sales-api@$P.iam.gserviceaccount.com
BSA=sales-build@$P.iam.gserviceaccount.com
DIST=accura-app-distribution@$P.iam.gserviceaccount.com

echo "== 1/4 Transcripts: Speech-to-Text and Translation for the sales backend"
gcloud services enable speech.googleapis.com translate.googleapis.com firebase.googleapis.com firebaseappdistribution.googleapis.com --project $P -q
for r in roles/serviceusage.serviceUsageConsumer roles/speech.client roles/cloudtranslate.user; do
  gcloud projects add-iam-policy-binding $P --member serviceAccount:$SA --role $r --condition=None -q >/dev/null
done

echo "== 2/4 Signing key: read-only for the sales build account"
for s in android-keystore-b64 android-keystore-password android-key-alias android-key-password; do
  gcloud secrets add-iam-policy-binding $s --project $NP --member serviceAccount:$BSA --role roles/secretmanager.secretAccessor -q >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding $DIST --project $P --member serviceAccount:$BSA --role roles/iam.serviceAccountTokenCreator -q >/dev/null

echo "== 3/4 Firebase app ai.soulvai.sales"
TOKEN=$(gcloud auth print-access-token)
fb() { curl -sS -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: $P" -H "Content-Type: application/json" "$@"; }
find_app() { fb "https://firebase.googleapis.com/v1beta1/projects/$P/androidApps?pageSize=100" | python3 -c 'import json,sys; print(next((a["appId"] for a in json.load(sys.stdin).get("apps",[]) if a.get("packageName")=="ai.soulvai.sales"),""))'; }
APPID=$(find_app)
if [ -z "$APPID" ]; then
  fb -X POST -d '{"packageName":"ai.soulvai.sales","displayName":"SoulvAI Sales"}' "https://firebase.googleapis.com/v1beta1/projects/$P/androidApps" >/dev/null
  for i in $(seq 20); do sleep 3; APPID=$(find_app); [ -n "$APPID" ] && break; done
fi
[ -n "$APPID" ] || { echo "Could not create the Firebase app." >&2; exit 1; }
echo "Firebase app: $APPID"

echo "== 4/4 Build, sign and send to testers (about 10 minutes)"
gcloud builds submit --config cloudbuild-android.yaml --project $P --region asia-south1 \
  --service-account projects/$P/serviceAccounts/$BSA \
  --substitutions _FIREBASE_APP=projects/744970824392/apps/$APPID . 2>&1 | grep -vE '^\s*$' | tail -25
echo "SETUP-FINISHED"
