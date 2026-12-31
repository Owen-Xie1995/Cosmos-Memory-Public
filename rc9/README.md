# Cosmos Memory · 0.4.0-rc.9 · Build 4209

[專案介紹](../README.md) · [English](#english) · [繁中與英文錄影](../docs/demo/rc9/README.md)

這是最後驗收的產品原始碼快照。已停止主動開發。保留核心、測試、Skill、選配入口、建置資源以及固定的來源與依賴清單。請從此目錄執行本版指令。

- [純來源安裝與移除](docs/user/INSTALL_SKILL_FROM_SOURCE.md)只需有 FTS5 的 Python 3.12。[合成示範](../docs/demo/rc9/README.md#try)使用新建暫存庫。
- [建置說明](docs/developer/MACOS_ARM64_BUILD.md)與[封裝操作](docs/user/INSTALL_MACOS_ARM64.md)保留工程記錄。沒有提供可下載的二進位套件。
- 這條開發線與根目錄保留的 [Source Preview](https://github.com/Owen-Xie1995/Cosmos-Memory-Public/tree/098df1108c4cc848e2b2173beb093f3013c01c12) 分開演進。RC9 缺少部分既有防護，包括舊合成庫管理器與個人庫的互斥檢查、SQLite 檔頭預檢，以及匯入確認時的路徑複檢。請只在自己控制、沒有符號連結的新目錄使用合成資料。不要沿用既有庫、連接正式客戶端、混用兩版工具或載入外部來源。

## English

This is the last verified product snapshot. Active development has ended. Run the archived commands from this directory. Start with the [source Skill](docs/user/INSTALL_SKILL_FROM_SOURCE.md#english) and [synthetic walkthrough](../docs/demo/rc9/README.md#try). The [build notes](docs/developer/MACOS_ARM64_BUILD.md#english) and [package guide](docs/user/INSTALL_MACOS_ARM64.md#english) document local engineering work. No binary is distributed.

The public Source Preview at the repository root evolved separately. RC9 lacks some of its checks for mixing legacy synthetic and personal store management, preflighting SQLite file headers and rechecking import paths at confirmation. Use only synthetic data in a fresh directory you control without symlinks. Do not reuse existing stores, mix the tools from the two trees, connect live clients or import external files.

[Project overview](../README.en.md) · [License](../LICENSE) · [NOTICE](../NOTICE) · [Third-party notices](../THIRD_PARTY_NOTICES.md) · [Brand policy](../BRAND_POLICY.md)
