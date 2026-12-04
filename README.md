# Cosmos Memory

[English](README.en.md) · [純來源 Skill 安裝](docs/user/INSTALL_SKILL_FROM_SOURCE.md) · [封裝版安裝](docs/user/INSTALL_MACOS_ARM64.md) · [從來源建置](docs/developer/MACOS_ARM64_BUILD.md) · [合成資料示範](docs/demo/QUICK_DEMO.md) · [來源檔案清單](PUBLIC_FILES.txt)

Cosmos Memory 把專案知識、決策與待辦保存在本機 SQLite。每筆記憶包含來源、專案與核對狀態。工作區 Skill 用於保存與召回上下文，Desktop 用於整理、備份並以 3D 檢視記憶關係。

本來源樹提供程式碼、工具與合成測試。只使用 Skill 時，可在 Apple Silicon Mac 上以自備 Python 3.12 和支援 FTS5 的 SQLite 直接[從來源安裝](docs/user/INSTALL_SKILL_FROM_SOURCE.md)。這條路線已用 Python 3.12.9 驗證，無須封裝 Python、Desktop 或雲端服務。要試用 Desktop 或隨附 Runtime 的套件，可依[建置指南](docs/developer/MACOS_ARM64_BUILD.md)從固定版本的官方依賴在本機建置。

## Apple Silicon 的三種本機建置形態

| 選擇 | 第一次使用 |
| --- | --- |
| **Desktop Only** | 開啟 App，選擇位置、輸入專案名稱並批准建庫。 |
| **Skill Only** | 用隨附工具建立或選擇相容的 Store，綁定後以安裝目錄作為 Agent 工作區。 |
| **Complete** | 明確將 Desktop 和 Skill 綁定至同一份 Store，從 App 或 Agent 工作區操作。 |

三種形態共享相同的 Core 和資料格式。建置工具核對[來源鎖](release/source.macos-arm64.json)與[依賴鎖](release/dependencies.macos-arm64.json)。本機建置使用 ad hoc 簽章，供本機試用與驗收。

## Demo

使用 Complete 建立隔離的合成庫，透過正式 Skill 保存一筆有來源的私密草稿，再到 Desktop 清單與 3D 宇宙查看。3D 位置用於視覺探索，線條代表已保存的關係。[合成資料示範步驟](docs/demo/QUICK_DEMO.md)

![歷史 local.12 R2 合成資料操作錄影](docs/demo/local12-r2/walkthrough.gif)

錄影來自歷史 local.12 R2 的實際 App 與合成資料。[錄製來源與範圍](docs/demo/local12-r2/README.md)

## AI 接入與資料控制

| 客戶端 | 接入方式 |
| --- | --- |
| Codex | 工作區原生 Skill，可保存及回讀。 |
| Claude Desktop | 本機 stdio MCP，以使用者核准的專案範圍運作。 |
| Google Antigravity | 工作區原生 Skill，已驗證唯讀摘要資訊。 |
| Gemini 一般聊天 | 自架 HTTPS MCP 為選配。 |

你可以選擇 AI 可使用的資料與專案。SQLite 保存在本機且未加密。草稿會保留「待核對」標示。3D 座標為示意布局，連線表示已儲存的關係。

## 授權

Cosmos Memory 自有程式碼採 [Apache-2.0](LICENSE)，歸屬資訊見 [NOTICE](NOTICE)。品牌與 Logo 依[品牌說明](BRAND_POLICY.md)另行管理。外部元件沿用各自的[授權與公告](THIRD_PARTY_NOTICES.md)。

[安全回報](SECURITY.md) · [貢獻指南](CONTRIBUTING.md)
