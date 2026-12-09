#!/usr/bin/env bash
# Deploy the sales server from the checked-out branch, then build and send
# the Android tester app. Run in Cloud Shell from the repo root:
#   bash ci/deploy.sh v7
# Steps: card-reading API on, database migrations, server image, deploy,
# health check, tester build (ci/android/setup.sh).
set -u
TAG="${1:?image tag, e.g. v7}"
P=cs-project-uet785ew
BSA=sales-build@$P.iam.gserviceaccount.com
IMG=asia-south1-docker.pkg.dev/$P/cloud-run-source-deploy/sales-api:$TAG
gcloud config set project $P -q 2>/dev/null
echo "== code: $(git log --oneline -1)"
echo "== card reading (Cloud Vision) on"; gcloud services enable vision.googleapis.com -q 2>&1 | tail -1
cd backend
npm ci --omit=dev --silent >/dev/null 2>&1
echo "== database"; DATABASE_URL="$(gcloud secrets versions access latest --secret SALES_DATABASE_URL)" node src/db/migrate.js 2>&1 | tail -3
# Owner alerts: Web Push keys and the scheduler's shared secret, made once
# and kept in Secret Manager.
echo "== alert keys"
if ! gcloud secrets describe SALES_VAPID_PRIVATE >/dev/null 2>&1; then
  KEYS=$(node -e "const k=require('web-push').generateVAPIDKeys();console.log(k.publicKey+' '+k.privateKey)")
  printf %s "${KEYS%% *}" | gcloud secrets create SALES_VAPID_PUBLIC --data-file=- -q >/dev/null
  printf %s "${KEYS##* }" | gcloud secrets create SALES_VAPID_PRIVATE --data-file=- -q >/dev/null
  echo "   made new push keys"
fi
if ! gcloud secrets describe SALES_ALERTS_TOKEN >/dev/null 2>&1; then
  openssl rand -hex 24 | tr -d '\n' | gcloud secrets create SALES_ALERTS_TOKEN --data-file=- -q >/dev/null
  echo "   made the scheduler token"
fi
RUN_SA=$(gcloud run services describe sales-api --region asia-south1 --format='value(spec.template.spec.serviceAccountName)')
for S in SALES_VAPID_PUBLIC SALES_VAPID_PRIVATE SALES_ALERTS_TOKEN; do
  gcloud secrets add-iam-policy-binding $S --member "serviceAccount:$RUN_SA" --role roles/secretmanager.secretAccessor -q >/dev/null 2>&1
done
echo "== server image $TAG"; gcloud builds submit --config cloudbuild.yaml --substitutions _IMG=$IMG --region asia-south1 --service-account projects/$P/serviceAccounts/$BSA . 2>&1 | grep -E 'STATUS|ERROR'
echo "== deploy"; gcloud run deploy sales-api --image $IMG --region asia-south1 -q \
  --update-secrets VAPID_PUBLIC_KEY=SALES_VAPID_PUBLIC:latest,VAPID_PRIVATE_KEY=SALES_VAPID_PRIVATE:latest,ALERTS_CRON_TOKEN=SALES_ALERTS_TOKEN:latest 2>&1 | tail -1
# The alert check every 15 minutes (Cloud Scheduler; free for up to 3 jobs).
echo "== alert schedule (every 15 min)"
gcloud services enable cloudscheduler.googleapis.com -q 2>&1 | tail -1
URL="$(gcloud run services describe sales-api --region asia-south1 --format='value(status.url)')/alerts/run"
TOKEN="$(gcloud secrets versions access latest --secret SALES_ALERTS_TOKEN)"
if gcloud scheduler jobs describe sales-alerts --location asia-south1 >/dev/null 2>&1; then
  gcloud scheduler jobs update http sales-alerts --location asia-south1 --schedule "*/15 * * * *" --time-zone Asia/Kolkata --uri "$URL" --http-method POST --update-headers "x-alerts-token=$TOKEN" -q 2>&1 | tail -1
else
  gcloud scheduler jobs create http sales-alerts --location asia-south1 --schedule "*/15 * * * *" --time-zone Asia/Kolkata --uri "$URL" --http-method POST --headers "x-alerts-token=$TOKEN" -q 2>&1 | tail -1
fi
echo "   first run: $(curl -s -X POST -H "x-alerts-token: $TOKEN" "$URL")"
echo "== health: $(curl -s "$(gcloud run services describe sales-api --region asia-south1 --format='value(status.url)')/health")"
cd ..
echo "== tester app"; bash ci/android/setup.sh 2>&1 | grep -E 'STATUS|ERROR|SETUP' | cut -c1-150
echo ALL-DONE
