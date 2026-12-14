#!/usr/bin/env sh
# 還原演練：把一份備份還原到「另外一套」隔離的資料庫與後端（compose 專案 hrms-drill），檢查備份是不是真的能用，
# 跑完連同資料一起刪除，不會碰到開發或正式環境。從來沒還原過的備份，不能算是備份。
#
# 用法：scripts/restore-drill.sh <備份資料夾> [--keep]
#   備份資料夾：放有 db-日期-時間.sql.gz（必要）與 uploads-日期-時間.tar.gz（建議）的地方；有多份時取檔名最新的
#   --keep：演練完不要刪除，留著可以自己連進去看（用完請執行 scripts/restore-drill.sh --clean）
# 取得備份：「系統設定 → 備份」下載（要再輸入密碼），或從 NAS、主機的 ./backups 複製。備份含全公司個資與薪資，演練完請刪除下載的檔案。
# 需要 Docker。演練環境用的是假的密鑰與設定，不會寄信、不會連 NAS。
set -eu
cd "$(dirname "$0")/.."

PROJECT=hrms-drill
WORK="$(pwd)/.tmp-drill"
compose() { docker compose -p "$PROJECT" --env-file "$WORK/drill.env" "$@"; }
clean() { [ -f "$WORK/drill.env" ] && compose down -v --remove-orphans >/dev/null 2>&1 || true; rm -rf "$WORK"; }

if [ "${1:-}" = "--clean" ]; then clean; echo "已清除演練環境"; exit 0; fi
SRC="${1:-}"; KEEP=0; [ "${2:-}" = "--keep" ] && KEEP=1
[ -n "$SRC" ] && [ -d "$SRC" ] || { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

FAILS=0
ok()   { printf '  ✓ %s\n' "$1"; }
bad()  { printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); }
warn() { printf '  ! %s\n' "$1"; }

DB_FILE="$(ls -1 "$SRC"/db-*.sql.gz 2>/dev/null | sort | tail -1 || true)"
UP_FILE="$(ls -1 "$SRC"/uploads-*.tar.gz 2>/dev/null | sort | tail -1 || true)"
[ -n "$DB_FILE" ] || { echo "在 $SRC 找不到 db-*.sql.gz"; exit 2; }

echo "== 1. 備份檔檢查 =="
echo "  資料庫：$(basename "$DB_FILE")  ($(du -h "$DB_FILE" | cut -f1))"
gzip -t "$DB_FILE" 2>/dev/null && ok "資料庫備份檔壓縮完整" || bad "資料庫備份檔損毀（gzip 檢查失敗）"
gunzip -c "$DB_FILE" | head -5 | grep -q "MariaDB dump\|MySQL dump" && ok "是資料庫匯出檔" || bad "內容不像資料庫匯出檔"
if [ -n "$UP_FILE" ]; then
  echo "  附件：$(basename "$UP_FILE")  ($(du -h "$UP_FILE" | cut -f1))"
  tar -tzf "$UP_FILE" >/dev/null 2>&1 && ok "附件備份檔完整" || bad "附件備份檔損毀"
else warn "沒有附件備份（uploads-*.tar.gz）：請假證明與合約附件無法驗證"; fi
STAMP="$(basename "$DB_FILE" | sed -n 's/^db-\([0-9]\{8\}\)-\([0-9]\{6\}\).*/\1\2/p')"
if [ -n "$STAMP" ]; then
  AGE_H=$(( ( $(date +%s) - $(date -j -f %Y%m%d%H%M%S "$STAMP" +%s 2>/dev/null || date -d "${STAMP%??????} ${STAMP#????????}" +%s 2>/dev/null || echo 0) ) / 3600 ))
  [ "$AGE_H" -le 36 ] && ok "備份是 ${AGE_H} 小時前做的" || warn "這份備份是 ${AGE_H} 小時前的（超過 36 小時）"
fi
[ "$FAILS" -eq 0 ] || { echo; echo "備份檔本身有問題，不繼續還原。"; exit 1; }

echo "== 2. 啟動隔離的演練環境 =="
clean; mkdir -p "$WORK/backups"
rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 24; }
cp server/tests/test.env "$WORK/drill.env"
{ echo; echo "DB_ROOT_PASSWORD=$(rand)"; echo "DB_PASSWORD=$(rand)"; echo "JWT_SECRET=drill-$(rand)$(rand)"; echo "DB_HOST_PORT=13336"; echo "BACKUP_DIR=$WORK/backups"; } >> "$WORK/drill.env"
trap '[ "$KEEP" -eq 1 ] || clean' EXIT INT TERM
compose up -d --build db >/dev/null 2>&1
i=0; okc=0
while [ "$okc" -lt 3 ]; do
  if compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" -e "SELECT 1"' >/dev/null 2>&1; then okc=$((okc + 1)); else okc=0; fi
  i=$((i + 1)); [ "$i" -gt 90 ] && { compose logs --tail 30 db; echo "資料庫沒有就緒"; exit 1; }; sleep 1
done
ok "資料庫容器就緒"

echo "== 3. 還原資料庫 =="
SQL() { compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE" -N -B -e "$1"' sh "$1"; }
if gunzip -c "$DB_FILE" | compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"'; then ok "資料庫還原完成"; else bad "資料庫還原失敗"; fi

echo "== 4. 啟動後端（會自動套用比備份新的資料庫更新） =="
compose up -d --build backend >/dev/null 2>&1
i=0
until compose exec -T backend wget -q -O /dev/null http://127.0.0.1:3001/api/health 2>/dev/null; do
  i=$((i + 1)); [ "$i" -gt 90 ] && { compose logs --tail 30 backend; bad "後端沒有就緒"; break; }; sleep 2
done
[ "$i" -le 90 ] && ok "後端啟動並通過健康檢查"

echo "== 5. 附件 =="
if [ -n "$UP_FILE" ]; then
  if cat "$UP_FILE" | compose exec -T backend tar -xzf - -C /app/uploads; then ok "附件還原完成（$(compose exec -T backend sh -c 'find /app/uploads -type f | wc -l' | tr -d ' ') 個檔案）"; else bad "附件還原失敗"; fi
fi
# 資料庫記錄的附件，檔案是否都在
MISSING="$(compose exec -T backend node -e "
const mysql = require('mysql2/promise'); const fs = require('fs'); const path = require('path');
(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const sets = [['leave_applications', 'leave-attachments'], ['employee_documents', 'employee-documents']];
  let total = 0, missing = 0;
  for (const [table, dir] of sets) {
    let rows = []; try { [rows] = await c.query('SELECT attachment FROM ?? WHERE attachment IS NOT NULL', [table]); } catch { continue; }
    for (const r of rows) { total += 1; if (!fs.existsSync(path.join('/app/uploads', dir, r.attachment))) missing += 1; }
  }
  console.log(total + ' ' + missing); await c.end();
})().catch(() => console.log('0 0'));
" 2>/dev/null | tail -1)"
set -- $MISSING; TOTAL_ATT="${1:-0}"; MISS_ATT="${2:-0}"
if [ "$TOTAL_ATT" -eq 0 ]; then warn "資料庫裡沒有任何附件記錄（沒有可驗證的附件）"
elif [ "$MISS_ATT" -eq 0 ]; then ok "資料庫記錄的 $TOTAL_ATT 個附件，檔案都在"
else bad "資料庫記錄的 $TOTAL_ATT 個附件，有 $MISS_ATT 個找不到檔案（附件備份可能比資料庫舊）"; fi

echo "== 6. 資料完整性 =="
count() { SQL "SELECT COUNT(*) FROM $1" 2>/dev/null | tr -d ' ' || echo "?"; }
for t in employees users leave_applications overtime_applications attendance_records payroll_snapshots audit_logs; do
  printf '  %-26s %s\n' "$t" "$(count $t)"
done
[ "$(count employees)" -gt 0 ] 2>/dev/null && ok "有員工資料" || bad "員工資料是空的"
[ "$(SQL "SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = TRUE" 2>/dev/null | tr -d ' ')" -ge 1 ] 2>/dev/null && ok "有啟用中的管理員帳號" || bad "沒有啟用中的管理員帳號"
LATEST="$(SQL "SELECT IFNULL(MAX(created_at), '無') FROM audit_logs" 2>/dev/null)"; echo "  最近一筆操作紀錄時間：$LATEST"
echo "  最近一個薪資月份：$(SQL "SELECT IFNULL(MAX(month), '無') FROM payroll_snapshots" 2>/dev/null)"
PDFPW="$(count payslip_pdf_passwords)"
[ "$PDFPW" != "?" ] && [ "$PDFPW" -gt 0 ] 2>/dev/null && warn "有 $PDFPW 位員工設定了薪資單 PDF 密碼；這些與資產來源金鑰是用 .env 的 JWT_SECRET 加密的，演練環境用假的 JWT_SECRET 所以解不開（正常）。真正遷移時要帶著原本的 .env"

echo
if [ "$FAILS" -eq 0 ]; then echo "演練通過：這份備份可以還原。"; else echo "演練失敗：$FAILS 項檢查沒過，請看上面的 ✗。"; fi
[ "$KEEP" -eq 1 ] && echo "已保留演練環境（專案 $PROJECT）；用完請執行 scripts/restore-drill.sh --clean"
echo "備份含個資與薪資：演練完請刪除下載的備份檔。"
[ "$FAILS" -eq 0 ]
