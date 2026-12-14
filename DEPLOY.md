# Docker 部署與測試指南

本專案以三個容器組成：

| 服務 | 說明 | 對外連接埠 |
|---|---|---|
| `frontend` | Nginx 提供前端靜態檔案，並將 `/api` 反向代理到 `backend` | `8080`（可用 `.env` 的 `FRONTEND_PORT` 修改） |
| `backend` | Express API 伺服器（含請假證明文件，存在 `uploads_data` volume） | 僅容器內網路可存取（不直接對外開放） |
| `db` | MariaDB，首次啟動會自動執行 `server/schema.sql` 建表 | 只綁定在主機的 `127.0.0.1:3306`（**不對外**；可用 `.env` 的 `DB_HOST_PORT` 修改）。要用 DB 工具連線請在主機上操作，或用 SSH 通道 |

## 前置需求

**不需要事先安裝任何東西。** `deploy.sh` 會自動檢查，缺 Docker 就幫你裝（見下一節）。唯一的要求是：
- Linux（Ubuntu／Debian／CentOS／RHEL／Fedora 等）需要 root 或 sudo，才能安裝套件與設定防火牆
- macOS／Windows 無法自動安裝：請先裝 Docker Desktop 或 OrbStack 並啟動

## 一鍵部署（新環境，兩個指令）

```sh
git clone <repo> && cd human-flow-system
./deploy.sh
```

`deploy.sh` 會依序檢查，**缺什麼就自動補上**，最後等服務真的可以使用才結束：

| 步驟 | 檢查內容 | 缺少時 |
|---|---|---|
| 1 | 作業系統與權限（root／sudo） | 提示 |
| 2 | Docker、Docker 服務、目前帳號的權限、Docker Compose v2 | 沒裝就用 Docker 官方腳本自動安裝；服務沒啟動就啟動；沒權限就改用 sudo 並把帳號加入 `docker` 群組 |
| 3 | 磁碟空間（至少 2 GB，建議 5 GB）、記憶體（建議 2 GB） | 空間不足會停止；記憶體偏低只警告 |
| 4 | 網頁埠（預設 8080）與資料庫埠（預設 3306）有沒有被佔用 | 自動換成下一個可用的埠，並寫進 `.env` |
| 5 | `.env` | 不存在就複製 `.env.example` 並產生隨機的 `DB_PASSWORD`／`DB_ROOT_PASSWORD`／`JWT_SECRET`（已存在的絕不覆蓋） |
| 6 | 防火牆（只處理啟用中的 ufw／firewalld） | 自動放行網頁埠；不想讓它動防火牆：`SKIP_FIREWALL=1 ./deploy.sh` |
| 7 | 建置並啟動 | `docker compose up --build -d` |
| 8 | 等待服務就緒（health check） | 3 分鐘內沒回應就印出紀錄並停止 |

完成後會印出網址，以及**初始管理員帳號與密碼**（只有第一次啟動會顯示一次，請立刻記下並登入後修改）。重複執行 `./deploy.sh` 是安全的：不會覆蓋 `.env`、沿用同一個埠、不會再顯示密碼。

只想檢查環境、不做任何變更：

```sh
./deploy.sh --check
```

初始管理員帳號只會在資料庫裡完全沒有管理員時自動建立，不會覆蓋既有帳號。如果之後要重設密碼，直接執行 `./deploy.sh --reset-admin`，會產生新的隨機密碼並顯示（帳號 `admin`）。

如果需要在啟動前先自訂設定（M365 單一登入、SMTP、`CORS_ORIGIN` 等非隨機生成的值），請改用下面「步驟 1～3」的手動流程，或是先執行 `cp .env.example .env` 編輯好想要的值後再執行 `./deploy.sh`（腳本偵測到 `.env` 已存在就不會覆蓋，只會直接啟動）。

## 手動部署（需要自訂設定時）

### 步驟 1：設定環境變數

```sh
cp .env.example .env
```

編輯 `.env`，至少要改這幾個值：

```
DB_PASSWORD=改成你的密碼
DB_ROOT_PASSWORD=改成另一組密碼（MariaDB root 專用）
JWT_SECRET=改成一組長度足夠的隨機字串
```

`.env` 不會被提交到版本控制。

如果要開啟「使用 Microsoft 帳號登入」（M365 SSO，選用），只需要設定 `MS_TENANT_ID`/`MS_CLIENT_ID` 兩個公開識別碼（**不需要 client secret**，採用 PKCE；需要 HTTPS），完整設定步驟見 [`API_SETUP_README.md`](API_SETUP_README.md#microsoft-365-單一登入選用)。沒設定就不會出現這個登入選項，不影響原本的帳號密碼登入。

也可以另外加開 Google Workspace 登入（與 Microsoft 並存）：填 `GOOGLE_CLIENT_ID` 與 `GOOGLE_HOSTED_DOMAIN`（公司網域）兩個公開設定，步驟見 [`API_SETUP_README.md`](API_SETUP_README.md#google-workspace-單一登入選用)。

### 步驟 2：建置並啟動

```sh
npm run docker:up
# 等同於：docker compose up --build -d
```

第一次啟動時，`db` 容器會依 `server/schema.sql` 自動建立所有資料表與範例假別類型。

確認三個容器都正常運作：

```sh
docker compose ps
```

看到 `db`、`backend`、`frontend` 都是 `running`（`db` 需等到 `healthy`）即可。

### 步驟 3：建立管理員登入帳號

```sh
ADMIN_PASSWORD=你的密碼 docker compose run --rm -e ADMIN_PASSWORD backend node seed-admin.js
```

（也可以用 `npm run docker:seed-admin`，但需要先手動 `export ADMIN_PASSWORD=你的密碼`）

看到 `✅ 已建立/更新管理員帳號：admin` 即成功。可用 `-e ADMIN_USERNAME=自訂帳號` 改帳號名稱。這支腳本每次執行都會覆蓋密碼，也用於之後重設密碼；跟「快速部署」流程裡自動建立初始帳號的 `auto-seed-admin.js` 是兩支不同的腳本（那支只在完全沒有管理員帳號時才會建立一次，不會覆蓋既有密碼）。

### 既有部署升級：套用資料庫結構異動

如果你的 `db_data` volume 是在某個功能上線前就建立的（已經有資料），需要依序套用尚未執行過的遷移檔（`server/migrations/` 目錄下按編號順序）：

```sh
# 特休週年結算功能
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/001_leave_periods.sql
npm run docker:migrate-leave-periods

# 假別核給功能（喪假/婚假等同一事由分次請假）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/002_leave_grants.sql

# 審核備註功能（核准/拒絕皆可填寫）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/003_review_notes.sql

# 通知設定改成存在資料庫，透過「系統設定」頁面管理（僅 admin 可見）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/004_notification_settings.sql

# 補休功能（加班可選換補休，依費率換算時數，透過請假申請使用）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/005_comp_time.sql

# 補上生理假假別
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/006_menstrual_leave.sql

# 員工新增性別欄位（用於限制生理假僅女性員工可請）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/007_employee_gender.sql

# 考勤匯入功能（員工新增考勤帳號欄位、新增考勤紀錄表）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/008_attendance.sql

# 請假紀錄匯入功能（報表「請假分析」可匯入外部系統匯出的請假紀錄）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/009_leave_import.sql

# 通知設定新增「允許自簽憑證」選項（公司自架郵件伺服器常見需要）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/010_smtp_self_signed.sql

# 年資福利提醒（旅遊補助、留任獎金等依年資觸發的提醒）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/011_seniority_benefits.sql

# 節日福利提醒（開工紅包、端午禮金、中秋禮金等日期每年不固定的全公司福利）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/012_holiday_benefits.sql

# 特休週年結算提醒（週年日前通知 HR，記錄是否已通知避免重複）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/013_leave_settlement_reminder.sql

# 薪資異動歷史與勞保／健保／勞退投保薪資（既有月薪會自動轉成第一筆紀錄）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/014_employee_compensation.sql

# 人事成本：保險費率與級距表、每月勞健退試算快照
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/015_payroll.sql

# 特休／補休調整異動記錄
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/016_leave_adjustment_logs.sql

# 薪資計算：計薪區間內的加班費與請假扣薪
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/017_payroll_variable.sql

# 排班制：員工出勤制度、假日津貼規則
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/018_schedule_mode_allowance.sql

# 自建打卡（階段 A）：打卡事件、裝置綁定、IP 限制、員工出勤來源、首次登入強制改密碼
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/019_punch.sql

# 自建打卡階段 B：班別與月份班表、補卡申請、公出、缺卡異常記錄
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/020_schedule_requests.sql

# 打卡異常統計：記錄被擋下的打卡嘗試（只從套用後開始記錄）
docker compose exec -T db mariadb -u root -p"你的 DB_ROOT_PASSWORD" hrms_database < server/migrations/021_punch_rejections.sql
```

> 套用 019 後，既有「員工」角色帳號下次登入必須先修改密碼。另外容器時區已改為 Asia/Taipei，升級時請重建容器（`docker compose up --build -d`）。

全新安裝（第一次啟動 `db` 容器）不需要這步，`schema.sql` 已經包含最新結構。

### 既有部署升級：修正錯誤的特休週年紀錄

舊版新增員工的邏輯有 bug：填入多年前的到職日時，特休週年區間會被建立成「到職日起算的第一年」，導致發放天數用了剛到職那年的級距，而不是實際年資對應的天數（例如年資 18 年卻只給 3 天）。更新到含此修正的版本後，執行一次即可修正所有已受影響的紀錄（已用天數不會被改動，重複執行也安全）：

```sh
npm run docker:fix-leave-periods
```

## 步驟 4：測試

### 4.1 後端健康檢查

```sh
curl http://localhost:8080/api/health
# 應回傳 {"status":"ok",...}
```

### 4.2 登入 API

```sh
curl -X POST http://localhost:8080/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"你剛才設定的密碼"}'
# 應回傳 { "token": "...", "user": {...} }
```

### 4.3 瀏覽器完整測試

打開 `http://localhost:8080`：

1. 應自動導向 `/login`，用剛建立的帳密登入
2. 登入後檢查各頁面：
   - **Dashboard**：統計數字、圖表是否正常顯示（資料庫剛建立時多數會是 0，屬正常）
   - **員工管理**：新增一筆員工 → 確認「假別管理 → 假別餘額」自動出現該員工的特休天數
   - **部門管理**：新增/編輯/刪除部門
   - **假別管理**：
     - 「假別設定」應看到 8 筆範例假別（特休、事假、病假、生理假、婚假、公假、喪假、補休）
     - 用剛新增的員工編號提交一筆請假申請 → 核准/拒絕
     - 「加班申請」提交一筆加班 → 核准/拒絕
     - 「國定假日」貼上一段測試 CSV 匯入，確認列表出現
   - 點側邊欄「登出」→ 應導回登入頁，且未登入時直接刷新任何頁面都會被導向 `/login`

### 4.4 確認未登入無法呼叫 API（驗證安全性）

```sh
curl -o /dev/null -s -w "%{http_code}\n" http://localhost:8080/api/employees
# 應回傳 401
```

## 上線後必做設定：通知通道

預設通知通道是「不發送」，所以**簽核提醒、考勤確認提醒、合約與到離職提醒、備份異常警示、費率更新通知都不會寄出**，要設定才有。管理員到「系統設定 → 通知設定」：

1. **選通知通道**：
   | 通道 | 適合 | 要準備 |
   |---|---|---|
   | Email（SMTP，一般帳密） | 公司有自己的郵件伺服器或支援 SMTP 密碼的服務 | 主機、埠、帳號、密碼、寄件人 |
   | Email（SMTP，OAuth2） | Microsoft 365 等不給 SMTP 密碼的環境 | 應用程式（用戶端）ID、密鑰、更新權杖（refresh token） |
   | Microsoft Teams | 只要團隊頻道有訊息、不需要個別通知 | 頻道的 Incoming Webhook 網址 |
2. **「通知收件人」**填人資信箱（可多個，逗號分隔）：HR 類通知（新申請、提醒、備份異常）寄到這裡。
3. **「寄送個人通知」**打開（需要 SMTP）：簽核者收到「待簽核」、申請人收到審核結果、試用期提醒直屬主管、到離職待辦指派給負責人。不開的話只有上面的收件人收得到。
4. 按**「傳送測試通知」**，確認收件人真的收到；沒收到先看垃圾信匣，再看 `docker compose logs backend` 有沒有 `[notifications]` 的錯誤。
5. 實測一次完整流程：用測試員工送一張請假，確認「收件人」收到新申請通知、簽核者收到待簽通知。
6. 寄件人要用公司網域的信箱，並請 IT 確認 SPF／DKIM，否則容易被當成垃圾信。

> 密碼、密鑰與權杖**只在畫面上輸入**，儲存後不會再顯示；不要寫進文件或 git。薪資單 PDF 寄送、郵件提醒都用同一組 SMTP 設定。

## 上線後必做設定：備份與還原演練

1. **設定 NAS 上傳**（見下方「上傳到 NAS」）並按「測試連線」「立即備份」，到「系統設定 → 備份」確認狀態是綠色「備份正常」。備份只放同一台主機，主機或磁碟故障會一起遺失。
2. **另外保存 `.env`**（不在備份內）：資料庫密碼與 `JWT_SECRET`。`JWT_SECRET` 除了登入，還用來加密**員工的薪資單 PDF 密碼**與**資產來源金鑰**；遷移時換掉它，這些會解不開（員工要重設 PDF 密碼、管理員要重填金鑰）。
3. **做一次還原演練**（上線後第一週，之後每季）：從「系統設定 → 備份」下載最近一份（資料庫與附件各一個檔，要再輸入密碼），放到一個資料夾，在任何有 Docker 的電腦上執行：

   ```sh
   scripts/restore-drill.sh ~/Downloads/備份資料夾
   ```

   腳本會在**另一套隔離環境**還原：檢查備份檔是否完整、還原資料庫與附件、啟動後端、核對員工與帳號、每個附件檔案是否都在，並印出各資料表筆數與最近一筆操作紀錄時間。最後顯示「演練通過」或哪一項沒過；跑完自動刪除，不會碰到正式資料。加 `--keep` 可以保留環境自己看（用完 `scripts/restore-drill.sh --clean`）。
4. 演練完**刪除下載的備份檔**（含全公司個資與薪資）。
5. 看演練結果：員工人數、最近操作時間要合理；**最近操作時間離備份時間很久，代表備份可能是空的或太舊**。

## 以 email 寄送加密 PDF 薪資單

人資可以把薪資單用 email 寄給每位員工（附件是 AES-256 加密的 PDF）。預設關閉。

**一次性設定（管理員）**

1. 「系統設定 → 通知」填好 SMTP（寄信用的郵件伺服器）。沒有它無法寄送。
2. 「系統設定 → 薪資單 PDF 寄送」：開啟功能，填寫**允許寄送的 email 網域**（例如公司網域）。只有這些網域的員工信箱會收到；其他網域、沒有 email 的人會被略過，避免寄到個人或錯誤的信箱。
3. 通知員工到「我的薪資單」設定自己的 **PDF 密碼**（至少 8 個字元，英數與符號，不能全是數字）。沒設定的人不會被寄送。

**每月寄送（人資）**

1. 薪資鎖定並「發布」之後，在發布區按「以 email 寄送 PDF」。
2. 先按「寄測試信給我」：寄一份虛構內容的測試 PDF 到你自己的信箱，畫面會顯示這份測試檔的開啟密碼，確認信件與密碼都正常。
3. 看收件名單的狀態：可寄送、已寄出、失敗、沒有 email、網域不符、未設密碼、已離職。確認後按「寄送給可寄的人」。
4. 寄送在背景逐人進行，畫面會自動更新進度。失敗的可按「重寄失敗的」，也可以單獨重寄某一位。

**安全設計**

- 信件本文沒有金額也沒有密碼；PDF 在記憶體產生、寄出後不留存。
- 員工的 PDF 密碼以 AES-256-GCM 加密保存，金鑰由 `.env` 的 `JWT_SECRET` 衍生，**不在資料庫裡**。因此資料庫備份單獨外流時看不到密碼；但**遷移主機時 `.env` 一定要帶過去**，否則（`JWT_SECRET` 變了）所有員工的 PDF 密碼都解不開，要請員工重新設定。
- 每次寄送、設定與清除密碼都留操作紀錄（不含密碼與金額）。
- 加密 PDF 防的是「順手被看到」，不是強保護：信箱被盜時，對方拿到檔案後仍可能離線猜密碼，所以密碼規則要求至少 8 碼且不能全是數字。請提醒員工不要使用身分證字號、生日或登入密碼。
- 中文字型內建思源黑體（SIL Open Font License，授權文件在 `server/fonts/`）。

## 資料備份與還原

`backup` 服務每天 02:30（台北時間）自動備份到主機的 `./backups`，保留 30 天；啟動時若 24 小時內沒有備份會先做一次。
可在 `.env` 用 `BACKUP_TIME`、`BACKUP_KEEP_DAYS`、`BACKUP_DIR` 調整。

- `db-日期-時間.sql.gz`：資料庫
- `uploads-日期-時間.tar.gz`：請假證明附件

備份內含個資與薪資，目錄權限只給 root（讀取要用 `sudo`）。**備份只放在同一台主機時，主機或磁碟故障會一起遺失**，
請設定下面的 NAS 上傳。`.env`（含資料庫密碼與 JWT 密鑰）不在備份內，要另外保存。

### 在畫面上確認每天有備份

管理員到「系統設定 → 備份」：

- 最上方是整體狀態（正常／要留意／可能已中斷）、最近一次成功備份的時間、連續幾天每天都有備份。
- **近 30 天每天一列**：本機備份（與 NAS 上傳）有沒有成功、幾點、多大；失敗的日子是紅色。
- **主機上實際存在的備份檔**清單（名稱、大小），可以下載。下載要再輸入登入密碼（Microsoft 登入者要 30 分鐘內登入過），每次下載都會留下操作紀錄。備份含全公司個資與薪資，下載後請存放在安全的位置、用完即刪。
- 超過 36 小時沒有成功備份、或備份服務沒在跑時，管理員每個畫面的頂端會出現紅色警示，月結檢查也會多一項「備份」，並依通知設定寄信（通知管道要先啟用）。

這個功能需要後端能唯讀讀取備份資料夾（`docker-compose.yml` 已加上掛載）；從舊版升級後要重新部署（`./deploy.sh`）才會生效。

### 上傳到 NAS（SMB）

用管理員登入，到「系統設定 → 備份」填寫後按「儲存」，再按「測試連線」。

| 欄位 | 說明 |
|---|---|
| 主機 | NAS 的 IP 或主機名稱（建議填 IP） |
| 分享資料夾 | 第一層分享名稱，例如 `backup` |
| 子資料夾 | 可留空；例如 `hrms/prod`，不存在會自動建立 |
| 帳號／密碼／網域 | 建議在 NAS 建一個只能存取該資料夾的專用帳號 |
| 遠端保留天數 | NAS 上超過天數的備份會刪除（只刪本系統產生的檔名） |

每次備份完成後上傳；NAS 暫時連不上時，下次會把缺少的檔案補傳。失敗會依系統的通知設定寄出通知。
需要主機能連到 NAS 的 TCP 445，NAS 需支援 SMB2 以上。NAS 密碼存在資料庫中（也會包含在備份裡）。

```sh
docker compose logs backup                       # 查看備份紀錄（失敗會顯示「錯誤」）
docker compose exec backup node backupWorker.js now   # 立刻備份（含上傳）一次
sudo ls -lh backups                              # 列出備份檔
```

### 還原

還原會**覆蓋目前的資料**，執行前請先做一次備份。

```sh
docker compose stop backend
sudo cat backups/db-YYYYMMDD-HHMMSS.sql.gz | gunzip \
  | docker compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"'
docker compose start backend
sudo cat backups/uploads-YYYYMMDD-HHMMSS.tar.gz | docker compose exec -T backend tar -xzf - -C /app/uploads
```

### 遷移到新主機

先在舊主機（還能開機時）準備：

1. 到「系統設定 → 備份」按「立即備份」，下載最新的 `db-…sql.gz` 與 `uploads-…tar.gz`（或從 NAS、`./backups` 取得）。
2. **另外保存 `.env`**（不在備份內，也不能放進 git）：資料庫密碼、`JWT_SECRET`、Microsoft 登入與郵件設定都在裡面。少了它：`JWT_SECRET` 換掉會讓所有人重新登入，員工設定的薪資單 PDF 密碼與資產來源金鑰（用它加密）會解不開，Microsoft 登入與郵件設定要重填。
3. 記下舊主機目前的版本（`git log -1`），新主機要用相同或較新的版本。

在新主機：

```sh
# 1. 安裝 Docker 與 git，取得程式，放回 .env（內容同舊主機）
git clone <專案網址> human-flow-system && cd human-flow-system
# 2. 建立服務（資料庫是空的，系統會先建立管理員帳號與資料表）
./deploy.sh
# 3. 還原資料庫與附件（會覆蓋目前資料；檔案放在 ./restore/，用 sudo 讀取）
docker compose stop backend backup
cat restore/db-YYYYMMDD-HHMMSS.sql.gz | gunzip \
  | docker compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"'
docker compose start backend
cat restore/uploads-YYYYMMDD-HHMMSS.tar.gz | docker compose exec -T backend tar -xzf - -C /app/uploads
docker compose start backup
```

接著檢查：

- 用原本的帳號登入，員工人數、最近的打卡、薪資月份、請假附件（開一個舊的）都在。
- 後端啟動時會自動套用比備份較新的資料庫更新，不需要手動處理。
- NAS 的設定（含密碼）在資料庫裡，會一起還原；到「系統設定 → 備份」按「測試連線」與「立即備份」，確認新主機也連得到 NAS、也能備份。
- 網址或 IP 有變：更新 cloudflared／DNS 指向新主機，`.env` 的 `CORS_ORIGIN` 與 Microsoft 登入的重新導向網址要改成新的。
- 舊主機先保留一段時間，確認新主機運作一個月結週期後再停用；舊主機上的備份檔與 `.env` 要安全刪除。

**建議每季做一次還原演練**：用 `scripts/restore-drill.sh <備份資料夾>` 一個指令在隔離環境還原最近一份備份並自動檢查（見上方「上線後必做設定：備份與還原演練」）；真正遷移到新主機前，也建議先演練一次。從來沒還原過的備份，不能算是備份。

## 真實使用者 IP 與對外埠

系統只在連線來自本機轉送（主機上的 cloudflared）時採信 `CF-Connecting-IP`；區網直接連 8080 埠一律記錄連線來源。
操作紀錄、打卡 IP 限制與登入失敗鎖定都依這個 IP。

- cloudflared 在別台機器：`.env` 設 `TRUSTED_PROXIES=那台的IP`
- 不需要區網直連：`.env` 設 `FRONTEND_BIND=127.0.0.1`，8080 只開在主機本機
- 檢查方式：`docker compose logs frontend | grep "trusted proxies"`

## 自動化測試

`npm test`（需要 Docker）：另外啟動獨立的資料庫與後端執行測試，結束後刪除，不會碰到現有資料。

## 常見問題

- **backend 容器一直重啟 / 連不上資料庫**：多半是 `db` 還沒 healthy 就被連線，或 `.env` 密碼與 compose 沒對上。查看記錄：`docker compose logs backend`、`docker compose logs db`。
- **改了程式碼但沒生效**：容器內的程式碼是建置時複製進去的，改完要重新建置：`docker compose up --build -d`。
- **想清空重來（含資料庫資料）**：`docker compose down -v`（`-v` 會刪除 `db_data` volume，資料庫內容會全部清空，請確認不需要保留再執行）。

## 停止服務

```sh
npm run docker:down
# 等同於：docker compose down
```

（不加 `-v`，資料庫資料會保留在 `db_data` volume，下次 `docker:up` 資料還在）

## 查看即時日誌

```sh
npm run docker:logs
```
