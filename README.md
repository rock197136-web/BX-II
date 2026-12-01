# BX-II 獨立副站

以 BX V3.47 為基礎，使用獨立 Firebase 專案 `bx-ii-5022a`，Firestore 位於 `asia-east1`。

- 裁判碼與選手碼均為 4 碼。
- localStorage、sessionStorage、Firebase 遊戲／典藏登入與 PWA 識別獨立。
- 選手唯讀與裁判寫入權限由 Firestore 規則驗證。
- 保留單機救援、五種賽制及原版素材。

部署網址：https://rock197136-web.github.io/BX-II/

測試與限制詳見 VALIDATION-BX-II.md。Firebase Web config 是公開用戶端設定，非服務帳戶憑證。
