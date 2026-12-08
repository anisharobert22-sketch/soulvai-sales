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
echo "== server image $TAG"; gcloud builds submit --config cloudbuild.yaml --substitutions _IMG=$IMG --region asia-south1 --service-account projects/$P/serviceAccounts/$BSA . 2>&1 | grep -E 'STATUS|ERROR'
echo "== deploy"; gcloud run deploy sales-api --image $IMG --region asia-south1 -q 2>&1 | tail -1
echo "== health: $(curl -s "$(gcloud run services describe sales-api --region asia-south1 --format='value(status.url)')/health")"
cd ..
echo "== tester app"; bash ci/android/setup.sh 2>&1 | grep -E 'STATUS|ERROR|SETUP' | cut -c1-150
echo ALL-DONE
