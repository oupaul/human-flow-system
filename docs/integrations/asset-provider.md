# 資產來源整合規格：查詢同仁目前借用的設備

> 這是人資系統（Human Flow）呼叫外部資產或庫存系統的**通用規格**。自家的庫存系統（inv）已經實作；其他公司的系統只要實作同樣的端點，在人資系統「系統設定 → 資產來源」填網址與金鑰就能接，不需要改人資系統。下面是庫存系統那邊的文件副本，以庫存系統專案的 `docs/integration-api.md` 為準。

讓其他系統（目前是人資系統）查「某位同仁目前借了哪些設備」。**唯讀**，只含借測記錄（借出、尚未歸還）。
這份格式是通用規格：其他資產或庫存系統只要實作同樣的端點與回傳格式，人資系統就能接。

## 驗證與限制

- 每個請求帶 `Authorization: Bearer <金鑰>`。金鑰由管理員在「系統整合（API）」頁面產生，**只顯示一次**；系統只存雜湊。
- 沒有金鑰（尚未啟用或已停用）→ `503 {"ok":false,"error":"integration_disabled"}`。
- 金鑰錯誤或缺少 → `401 {"ok":false,"error":"unauthorized"}`。
- 來源 IP 不在管理員設定的允許清單 → `403 {"ok":false,"error":"ip_not_allowed"}`（清單留空＝不限制）。
- 每個來源 IP 每分鐘最多 120 次，超過 → `429`，帶 `Retry-After`。
- 所有回應都是 JSON，成功時 `ok: true`。

## 識別同仁

用**借用人 Email**（借測時填寫，系統以小寫存放；比對不分大小寫）。沒填借用人的借測記錄不會出現在結果裡。

## 端點

### `GET /api/integrations/v1/ping`
測試連線與金鑰。

```json
{ "ok": true, "service": "inventory", "version": "1.1.0", "time": "2026-12-14T09:00:00.000Z" }
```

### `GET /api/integrations/v1/holdings?email=<Email>`
某位同仁目前借用中的項目，到期日早的在前（沒有到期日的排最後）。

```json
{
  "ok": true,
  "email": "someone@example.com",
  "count": 1,
  "items": [
    {
      "loanId": 42,
      "partNumber": "NB-001",
      "partName": "筆記型電腦",
      "specification": "14 吋",
      "unit": "台",
      "quantity": 1,
      "outDate": "2026-12-01",
      "dueDate": "2027-01-31",
      "overdue": false
    }
  ]
}
```

- `quantity` 是**尚未歸還**的數量（部分歸還時只算剩下的）。
- `dueDate` 可能是 `null`；`overdue` 以台灣時間（UTC+8）判斷。
- Email 格式不正確 → `400 {"ok":false,"error":"invalid_email"}`。查不到人也是 `200`，`count` 為 0。

### `GET /api/integrations/v1/holdings/summary`
所有有借用中項目的同仁，供一次取回做列表顯示。

```json
{ "ok": true, "people": [ { "email": "someone@example.com", "count": 2, "overdueCount": 1 } ] }
```

## 在本系統這邊的設定

1. 管理員：「系統整合（API）」→ 產生金鑰，複製到呼叫端的設定。
2. 建議填寫**允許的來源 IP**（呼叫端主機）。
3. 借測時填「借用人 Email」；舊的借出中記錄到「借出中」頁補填。

## 其他系統要實作的最小集合

只要提供 `ping`、`holdings`（`summary` 可選）三個 GET 端點，格式如上，並用 Bearer 金鑰驗證。
