#!/bin/sh
# One-time (idempotent) setup of the single-node Garage S3 store used for
# Bigcapital attachments, through the Garage admin API v1:
#   1. assign the node a layout role and apply the layout,
#   2. import the access key whose id/secret Coolify generated,
#   3. create the bucket and allow the key on it.
set -eu

ADMIN_URL="${GARAGE_ADMIN_URL:-http://garage:3903}"
BUCKET="${S3_BUCKET:-bigcapital}"
CAPACITY="${GARAGE_CAPACITY_BYTES:-10000000000}"
ZONE="${GARAGE_ZONE:-dc1}"

case "${S3_ENDPOINT:-http://garage:3900}" in
  http://garage:3900*) ;;
  *) echo "S3_ENDPOINT points to an external store (${S3_ENDPOINT}); nothing to set up in Garage."; exit 0 ;;
esac

: "${GARAGE_ADMIN_TOKEN:?GARAGE_ADMIN_TOKEN is required}"
: "${S3_ACCESS_KEY_ID:?S3_ACCESS_KEY_ID is required}"
: "${S3_SECRET_ACCESS_KEY:?S3_SECRET_ACCESS_KEY is required}"

api() {
  method="$1"; path="$2"; shift 2
  curl -sS --fail-with-body -X "$method" \
    -H "Authorization: Bearer ${GARAGE_ADMIN_TOKEN}" \
    -H 'Content-Type: application/json' \
    "${ADMIN_URL}${path}" "$@"
}

echo "==> Waiting for the Garage admin API..."
i=0
until api GET /v1/status >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo "Garage admin API did not answer at ${ADMIN_URL}" >&2
    api GET /v1/status || true
    exit 1
  fi
  sleep 2
done

NODE_ID="$(api GET /v1/status | jq -r '.node')"
if [ -z "$NODE_ID" ] || [ "$NODE_ID" = "null" ]; then
  echo "Could not read the Garage node id from /v1/status" >&2
  exit 1
fi
# The applied layout lists every node that has a role: {version, roles: [{id, zone, capacity, tags}], ...}.
HAS_ROLE="$(api GET /v1/layout | jq -r --arg id "$NODE_ID" '[.roles[]? | select(.id == $id)] | length')"

if [ "$HAS_ROLE" = "0" ]; then
  echo "==> Assigning layout to node ${NODE_ID}..."
  api POST /v1/layout -d "[{\"id\":\"${NODE_ID}\",\"zone\":\"${ZONE}\",\"capacity\":${CAPACITY},\"tags\":[]}]" >/dev/null
  NEXT_VERSION="$(api GET /v1/layout | jq -r '.version + 1')"
  api POST /v1/layout/apply -d "{\"version\":${NEXT_VERSION}}" >/dev/null
  echo "    layout version ${NEXT_VERSION} applied"
else
  echo "==> Node already has a layout role."
fi

echo "==> Waiting for the cluster to be healthy..."
i=0
until [ "$(api GET /v1/health 2>/dev/null | jq -r '.status' 2>/dev/null)" = "healthy" ]; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo "Garage cluster is not healthy:" >&2
    api GET /v1/health || true
    exit 1
  fi
  sleep 2
done

if api GET "/v1/key?id=${S3_ACCESS_KEY_ID}" >/dev/null 2>&1; then
  echo "==> Access key ${S3_ACCESS_KEY_ID} already exists."
else
  echo "==> Importing access key ${S3_ACCESS_KEY_ID}..."
  api POST /v1/key/import \
    -d "{\"name\":\"bigcapital\",\"accessKeyId\":\"${S3_ACCESS_KEY_ID}\",\"secretAccessKey\":\"${S3_SECRET_ACCESS_KEY}\"}" >/dev/null
fi

BUCKET_ID="$(api GET "/v1/bucket?globalAlias=${BUCKET}" 2>/dev/null | jq -r '.id // empty' || true)"
if [ -z "$BUCKET_ID" ]; then
  echo "==> Creating bucket ${BUCKET}..."
  BUCKET_ID="$(api POST /v1/bucket -d "{\"globalAlias\":\"${BUCKET}\"}" | jq -r '.id')"
else
  echo "==> Bucket ${BUCKET} already exists."
fi

echo "==> Allowing the key on bucket ${BUCKET}..."
api POST /v1/bucket/allow \
  -d "{\"bucketId\":\"${BUCKET_ID}\",\"accessKeyId\":\"${S3_ACCESS_KEY_ID}\",\"permissions\":{\"read\":true,\"write\":true,\"owner\":true}}" >/dev/null

echo "==> Garage is ready (bucket ${BUCKET})."
