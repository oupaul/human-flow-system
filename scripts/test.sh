#!/usr/bin/env sh
# 自動化測試：另外啟動一套獨立的資料庫與後端（compose 專案 hrms-test），跑完連同資料一起刪除，
# 不會碰到開發或正式環境的資料。用法：npm test　（需要 Docker）
set -eu
cd "$(dirname "$0")/.."

# 深色模式的狀態色對照要和程式碼用到的 class 同步（新增了顏色卻忘了重新產生，這裡就會擋下來）
node scripts/dark/generate-dark-palette.mjs --check

compose() { docker compose -p hrms-test --env-file server/tests/test.env "$@"; }
cleanup() { compose down -v --remove-orphans >/dev/null 2>&1 || true; rm -rf .tmp-test-backups; }
trap cleanup EXIT INT TERM
cleanup

# 備份檔下載測試要有一個檔案：內容是 hello 的 gzip
mkdir -p .tmp-test-backups && printf hello | gzip > .tmp-test-backups/db-20250101-000000.sql.gz

echo "啟動測試環境…"
compose up -d --build db backend >/dev/null

i=0
until compose exec -T backend wget -q -O /dev/null http://127.0.0.1:3001/api/health 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then compose logs --tail 40 backend; echo "後端沒有就緒"; exit 1; fi
  sleep 2
done

# 資料庫容器首次啟動時會先開一個暫時的伺服器跑初始化、再重啟，健康檢查可能在這段期間就通過，
# 導致測試一開始連線被拒（ECONNREFUSED）。這裡要求資料庫「連續 3 次」都連得上且能查詢，才開始測試
ok=0
i=0
while [ "$ok" -lt 3 ]; do
  if compose exec -T backend node -e "
    const mysql = require('mysql2/promise');
    mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME })
      .then((c) => c.query('SELECT 1').then(() => c.end())).then(() => process.exit(0)).catch(() => process.exit(1));
  " >/dev/null 2>&1; then ok=$((ok + 1)); else ok=0; fi
  i=$((i + 1))
  if [ "$i" -gt 90 ]; then compose logs --tail 40 db; echo "資料庫沒有穩定就緒"; exit 1; fi
  sleep 1
done

if ! compose exec -T -e ALLOW_DB_TESTS=1 backend node --test --test-concurrency=1 tests/unit.test.mjs tests/api.test.mjs; then
  echo "---- 後端紀錄（最後 40 行）----"
  compose logs --tail 40 backend
  exit 1
fi
