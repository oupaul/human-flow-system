# HANDOFF（目前狀態，每次覆寫成最新）

## 更新時間 / 使用工具
2026-12-28 / Claude Code。最新功能 commit：`a22d34a`（main，已 push，工作區乾淨）。測試 139 項全過。
更早的逐項施工紀錄已從本檔移除，可用 `git log -p -- docs/ai/HANDOFF.md` 查；決策與原因見 `DECISIONS.md`。

## 目前目標
系統功能已齊備，進入「部署後設定與實機驗證」階段：本檔「待實機驗證」是主要待辦，其餘由使用者視需要提出新需求。

## 已完成（依模組，細節看對應程式與 DECISIONS）
- **人員／簽核**：員工、部門、帳號與權限（含登入簡稱、Microsoft／Google 單一登入）、可自訂多層簽核、直屬主管、不能審自己、操作紀錄（保存 2 年）、今日使用者、系統狀態頁（`server/systemStatus.js`）。
- **請假／加班／餘額**：假別管理、特休與補休、餘額調整與核對、請假時段（半天、小時）、列表篩選分頁、通用匯入（請假、加班、已用結餘、教育訓練）與整批還原。
- **排班**：班別、拖曳編輯、值班、發布、主管限同部門；彈性工時（指定人員）；**一般員工可看同部門已發布的班表**（唯讀，`GET /schedule/team`、`pages/TeamSchedule.tsx`，員工路由 `/my/schedule`，只帶姓名、編號、部門；員工仍不能看全公司班表；權限對照表在「考勤與班表」群組的「班表（查看）」下一列，項目 `attendance.teamSchedule`，員工欄為「同部門」，「班表（查看）」的員工欄維持「無」並附說明）。
- **考勤**：打卡（系統打卡、門禁匯入、外部 Excel）、考勤紀錄（日期區間、本期／上一期、在班時間欄）、每月考勤確認（確認基準可選日曆月或計薪區間、自訂起迄日、我的考勤＋考勤核對、更正打卡可停用、異常說明選項可自訂並可指定必填、必填醒目提醒）、寬限規則與外出打卡、**幾點後到班需補請假**（開關＋兩種處理方式，設定在計薪規則的寬限區塊）、**補齊整天沒打卡的上班日**（`server/noPunchFill.js`；人工預覽補齊＋可選的每 6 小時自動補，預設關）。
- **薪資／福利**：每月試算、覆核與鎖定、費率與級距官方同步、月結檢查、員工薪資單（我的薪資單、加密 PDF email 寄送、可勾選多人補發）、績效獎金（核定簽核）、福利提醒。
- **資料匯入**：Excel／門禁／通用匯入；**外勤筋斗雲 API 匯入**（打卡、請假、加班；`server/sjdcCloud.js`、`attendanceImportCore.js`；連線設定在系統設定「整合」；取回一次暫存預覽、確認不再呼叫）。
- **郵件**：SMTP，或 **Microsoft 365（Graph）**（`server/graphMail.js`；設定頁選「郵件寄送方式」；通知、個人通知、薪資單 PDF 都走同一路徑）。
- **權限微調**（`server/permissions.js`、`permissionRoutes.js`）：管理員在「權限對照表」可收回人資、主管的功能（只能收回），後端統一關卡擋下；選單與主要頁面的按鈕、整頁依 `usePermissions` 隱藏。
- **其他**：深色模式、三語系（zh-TW／en／ja）、操作手冊四本與 PDF、備份（每日、NAS、還原說明）、資安修補。

## 待實機驗證（開發環境沒有真實對象，只用模擬測過）
1. **Microsoft 365 寄信**：Azure 應用程式的 Mail.Send 與寄件信箱的 Exchange 存取原則；使用者目前以個人帳號作為預設寄件人。用「傳送測試通知」與薪資單「寄測試信給我」驗證。
2. **筋斗雲 API**：打卡、請假、加班的真實回應格式、「測試連線」的行為、額度扣法（打卡按人×月；請假加班按筆）。第一次用一位員工、一個月；請假加班先選「只建立紀錄，不動餘額」。假別名稱要和本系統相同。
3. **整天沒打卡補齊**：部署後先用預覽看結果再決定是否開自動補；匯入來源只補到資料截止日。
4. **權限微調**：收回後用該角色帳號跑一遍日常操作；「檢視」類被收回會連帶影響依賴它的下拉選單。列表上的鎖定／送審／刪除與獎金核定按鈕因示範資料沒有對應狀態，只確認程式有接上。
5. **員工部門班表**：部署後用員工帳號確認看得到同部門已發布的班表；空白通常是該部門本月班表還沒「發布」。員工版頁面較窄，月底幾天要橫向捲動；範圍（同部門、已發布、唯讀）是預設決定，使用者可要求放寬或收緊。
6. 其他舊項：特休「導入前已休」基準、固定津貼、到職折算等與會計確認過的規則已上線；備份 NAS 還原演練、通知通道設定仍是使用者側待辦。

## 已知限制／可做的下一步（使用者提了才做）
- 權限微調只能「整項收回」：教育訓練、合約與證照、到離職清單、考勤核對、績效獎金（核定除外）不分檢視與編輯；若要細分需先拆權限目錄與路由對照。「計薪規則」分頁收回編輯後整個隱藏（面板沒有唯讀模式）。
- 筋斗雲 API：事後被撤銷的假單、加班不會自動撤銷本系統已匯入的；請假、加班真實格式未驗證。
- 所得稅與二代健保補充保費未自動計算；休息時間目前只有分鐘數（可加指定時段）；午休固定 12:00–13:00。
- 登入安全項目納入系統狀態、「系統已啟動」通知、react-router v7／zod v4 升級、xlsx 固定在 `server/vendor/xlsx-0.20.3.tgz` 需手動追蹤。

## 注意事項（踩過的坑、不可動的部分）
- **工作規則**：未經使用者說「commit 並 push」不得 commit／push；完成後詢問「要 commit 並 push 嗎？」；回覆一律正體中文；更新本檔與 DECISIONS。
- **機敏資料**：密碼、API key、token、憑證、連線字串、真實姓名、公司／客戶名稱、真實 IP 與主機名稱一律不寫進專案或交接檔；範本、測試只用虛構資料（IP 用文件保留區段）；不讀寫 `.env`，只參考 `.env.example`。筋斗雲與 Azure 的連線資料只在設定頁輸入。
- **新增後端相依套件**要同時加到根目錄與 `server/package.json`，否則 Docker 部署會靜默失敗（Graph、筋斗雲都沒有新增套件）。
- **後端訊息**：中文的 `error`／`message`／`new XError(`／`fail(res, error, '…')` 字面字串都必須在 `server/i18n/messages.js` 有英日對照，`npm test` 會掃描；只寄信的文字用別的屬性名（例如 `alertText`）。
- **權限**：主管或人資能用的新路由必須列進 `server/permissionRoutes.js`，樣式不可蓋到沒有角色限制的路由（員工自己的功能）；自動測試「權限微調」會檢查並列出漏掉的路由。新增的權限項目要補 `server/permissions.js`（含 probe）與 `accounts.json` 三語標籤。
- **深色模式**：新用調色盤色彩 class 要跑 `npm run dark:palette`，`npm test` 會檢查是否最新；稽核腳本 `scripts/dark/audit.mjs`。
- **測試**：`npm test` 另起獨立資料庫與後端（compose 專案 `hrms-test`），跑完刪除；網路呼叫外部服務（Graph、筋斗雲）的測試用 stub 取代 `fetch`，且要在測試行程內直接呼叫函式（HTTP 路徑會走到伺服器行程，stub 無效）；測試用的資料月份避開已鎖定的薪資月份（例如 2093 年）。
- **示範環境與文件**：`docker compose -p hrms-demo --env-file scripts/demo/demo.env up -d --build`（網址 18080）；截圖 `node scripts/demo/screenshots.mjs <關鍵字>`；PDF `node scripts/manual/build-pdf.mjs <employee|manager|hr|admin>`；語音檔不放專案（放 `~/Desktop/voice-samples`）。
- **正式環境**：只能唯讀檢查（SELECT）；本機若與正式主機不同網段無法連線，不繞過 SSH 主機金鑰驗證，不索取使用者密碼。部署：`git pull && ./deploy.sh`（會自動套用遷移，目前到 `089_permission_overrides.sql`），部署後請強制重新整理。
- **考勤與薪資規則重點**：打卡、遲到早退判定在 `server/graceRules.js` 的 `evaluateDay`（扣午休、請假時段抵銷、免計、彈性工時、需請假）；匯入寫入共用 `attendanceImportCore.js`（保留手動修改、免打卡與門禁來源不收、已改系統打卡者只收啟用日之前）；考勤確認期間的邏輯在 `server/attendanceConfirm.js`（`rangeFor`／`keyOfDateFor` 等純函式）。薪資規則與會計確認結果見 `docs/plans/payroll.md` 與 DECISIONS。
- **郵件**：`mail_provider`＝smtp／graph；Graph 附件合計上限約 3 MB；用戶端密碼會到期；SMTP 的 OAuth2 模式只適用 Google，不能用於 Microsoft 365。

## 2026-12-28 登入方式「僅單一登入」（尚未 commit，Claude Code）
- 需求：用 M365 SSO 的人「重設密碼」沒意義且造成困擾。使用者決定：照建議做、管理員保留密碼登入。
- 後端：migration 090（`login_settings.ssoOnly`，預設關）；`server/loginMode.js`（`isSsoOnly`：設定開啟**且**至少一個單一登入可用才生效，避免鎖死全公司；`passwordAllowed(ssoOnly, role)`：管理員永遠可以；`GET /api/auth/mode` 公開；`GET／PUT /settings/login` admin；沒有單一登入可用時開啟回 409）。`index.js`：密碼登入在驗證密碼**之後**才擋一般帳號（403 `SSO_ONLY`，才不洩漏帳號是否存在）、`PUT /auth/change-password`、`POST /employees/:id/reset-password`、`POST /accounts/:id/reset-password`（對管理員帳號仍可）、新增員工 `temporaryPassword` 回 null。
- 前端：`hooks/useLoginMode.ts`、`Login.tsx`（僅 SSO 隱藏密碼表單，「管理員登入」連結展開）、`Layout`／`EmployeeLayout` 隱藏修改密碼（管理員除外）、`EmployeeTable`／`Accounts` 隱藏重設密碼、`settings/LoginModeCard.tsx`（「整合」分頁最上方）；三語、管理員手冊 03-settings 已補。測試 140 項（新增 1 項）。
- 驗證：示範環境用假的 Microsoft 識別碼啟用單一登入後，確認登入頁、員工頁首、員工管理按鈕、員工密碼登入 403、管理員密碼登入 200。**未用真實 Microsoft 登入驗證過整條流程。**
- 注意：沒有 M365 帳號的人（工讀生等）在僅單一登入下無法登入；開啟前先確認全員都能用 SSO，且至少一位管理員知道自己的密碼。
- 2026-12-28 補充（尚未 commit）：薪資資料外洩檢查。用示範資料以主管、員工帳號掃過所有可呼叫的 GET 路由與薪資相關路由，確認沒有金額欄位外洩；發現主管的員工清單帶有 `excludeFromPayroll`（會透露誰不列入薪資計算，例如老闆），已加進 `SALARY_FIELDS`（`server/index.js`，非 admin／hr 的 JSON 回應一律移除 `monthlySalary`、`cashOutAmount`、`excludeFromPayroll`）。新增測試「主管與員工看不到任何人的薪資資料」。新增含金額的欄位或路由時：路由用 `SALARY_ROLES`／`requireRole('admin','hr')`，回應欄位名稱若會出現在主管、員工能打開的路由，要加進 `SALARY_FIELDS`。
