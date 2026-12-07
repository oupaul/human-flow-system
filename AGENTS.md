# Human Flow System（人事管理系統）

正體中文人事管理系統：員工與部門、請假／加班審核、特休與補休、考勤分析、通知。詳見 README.md。

## 技術棧與常用指令
- 前端：Vite + React + TypeScript + shadcn/ui；後端：Express + MariaDB（JWT）；Docker Compose 部署
- 開發：`npm run dev`（前端）、`npm run server:dev`（後端）
- 測試：`npm test`；部署見 DEPLOY.md

## 跨工具交接規則（必須遵守）
本專案會在 terminal、Claude Desktop、Herder 等不同工具間切換，對話紀錄不會共用，專案檔案是唯一事實來源。
1. 開始工作前，先讀 `docs/ai/HANDOFF.md` 與 `docs/ai/DECISIONS.md`。
2. 完成一段工作、或使用者說要換工具／收工時，更新 `docs/ai/HANDOFF.md`（覆寫為最新狀態，並註明使用的工具與時間）。
3. 做出架構、技術選型或取捨決定時，追加到 `docs/ai/DECISIONS.md`（含原因與被否決方案）。
4. **機敏資料禁止寫入**：這些檔案可能被推上 GitHub。HANDOFF／DECISIONS／本檔不得出現密碼、API key、token、憑證、連線字串、個人資料、客戶或財務資料。需要時只寫「放在哪裡」（例如「見 .env 的變數名」），不寫內容。
5. 專案有 .env（含連線與密鑰）；只可參考 .env.example，不得讀出或寫出 .env 內容。
