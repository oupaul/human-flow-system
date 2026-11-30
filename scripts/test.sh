#!/usr/bin/env sh
# 自動化測試：另外啟動一套獨立的資料庫與後端（compose 專案 hrms-test），跑完連同資料一起刪除，
# 不會碰到開發或正式環境的資料。用法：npm test　（需要 Docker）
set -eu
cd "$(dirname "$0")/.."

compose() { docker compose -p hrms-test --env-file server/tests/test.env "$@"; }
cleanup() { compose down -v --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM
cleanup

echo "啟動測試環境…"
compose up -d --build db backend >/dev/null

i=0
until compose exec -T backend wget -q -O /dev/null http://127.0.0.1:3001/api/health 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then compose logs --tail 40 backend; echo "後端沒有就緒"; exit 1; fi
  sleep 2
done

if ! compose exec -T -e ALLOW_DB_TESTS=1 backend node --test --test-concurrency=1 tests/unit.test.mjs tests/api.test.mjs; then
  echo "---- 後端紀錄（最後 40 行）----"
  compose logs --tail 40 backend
  exit 1
fi
