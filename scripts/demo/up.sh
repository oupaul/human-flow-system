#!/usr/bin/env sh
# 使用手冊截圖用的示範環境（虛構資料，與開發、正式環境完全隔離：compose 專案 hrms-demo，網址 http://localhost:18080）
# 用法：scripts/demo/up.sh        啟動並灌入虛構資料（第一次會建置映像檔，需要幾分鐘）
#       scripts/demo/up.sh down   關閉並刪除示範資料
set -eu
cd "$(dirname "$0")/../.."
compose() { docker compose -p hrms-demo --env-file scripts/demo/demo.env "$@"; }
if [ "${1:-}" = "down" ]; then compose down -v --remove-orphans; rm -rf .tmp-demo-backups; [ -f .tmp-demo-stub.pid ] && kill "$(cat .tmp-demo-stub.pid)" 2>/dev/null; rm -f .tmp-demo-stub.pid; exit 0; fi
mkdir -p .tmp-demo-backups
# 假的庫存系統（資產來源示範用）：先確保舊的已關掉再啟動
[ -f .tmp-demo-stub.pid ] && kill "$(cat .tmp-demo-stub.pid)" 2>/dev/null
node scripts/demo/asset-provider-stub.mjs > /dev/null 2>&1 &
echo $! > .tmp-demo-stub.pid
compose up -d --build db backend frontend backup
i=0
until compose exec -T backend wget -q -O /dev/null http://127.0.0.1:3001/api/health 2>/dev/null; do
  i=$((i + 1)); [ "$i" -gt 90 ] && { compose logs --tail 40 backend; echo "後端沒有就緒"; exit 1; }; sleep 2
done
# 資料庫剛建好時，後端啟動當下「自動建立管理員」偶爾會連不上（ECONNREFUSED），重啟一次確保管理員帳號存在
compose restart backend >/dev/null
i=0
until compose exec -T backend wget -q -O /dev/null http://127.0.0.1:3001/api/health 2>/dev/null; do
  i=$((i + 1)); [ "$i" -gt 90 ] && { echo "後端沒有就緒"; exit 1; }; sleep 2
done
sleep 5
compose cp scripts/demo/seed.mjs backend:/app/demo-seed.mjs
compose exec -T backend node demo-seed.mjs
echo "示範環境已就緒：http://localhost:18080（帳號與密碼見 scripts/demo/seed.mjs 開頭的說明）"
