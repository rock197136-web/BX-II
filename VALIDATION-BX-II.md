# BX-II V3.47 驗證紀錄

日期：2026-12-02（台灣）

## 已通過

- 原始 app.js/index.html 基於主站 V3.47；主站未修改。
- 四碼格式、輸入限制、分享、代碼解析與安全規則一致。
- Firestore 本機模擬器 18/18 組測試通過，使用實際 cloudSync 程式。
- 包含 36 人／64 場、選手唯讀、裁判寫入、代碼刷新、舊碼失效、私人裁判碼、典藏擁有者隔離。
- 單淘汰、雙敗、單循環、雙循環及 3v3 產生的實際賽程同步測試通過。
- 既有讀取節省、監聽重試與單機救援測試通過。
- 副站本機儲存鍵均採 bx-ii 命名空間；PWA id/scope/start_url 為 /BX-II/；遊戲與典藏 Firebase app 名稱獨立。

## 範圍與限制

- 安全規則為經測試原型；巢狀賽事／典藏資料的內容驗證並非完整安全稽核。
- 四碼依主辦要求保留。代碼為持有即授權，須妥善保管裁判碼；較長代碼有更大猜測空間。
- 規則不允許列出全部賽事或代碼；建立時以交易防撞碼。
- 同一 github.io origin 的儲存隔離採命名空間，並非不同網域的瀏覽器安全邊界。
- 此版本未新增 Service Worker；單機救援保留已載入頁面的操作，不保證斷網後首次載入。
- 模擬器測試不等同現場多部實體手機壓力測試。

## 本機測試

node cloud-read.test.cjs
node listener-retry.test.cjs
node sync-rescue.test.cjs

安全測試使用官方 Firestore Emulator JAR、demo-bx-ii、127.0.0.1:8181。啟動後：
FIRESTORE_EMULATOR_HOST=127.0.0.1:8181 node --test security.test.cjs
依賴 firebase@10.13.0 與 @firebase/rules-unit-testing@3.0.4。測試禁止非 loopback 網路。
