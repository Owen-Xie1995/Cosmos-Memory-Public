# Cosmos Memory

[English](README.en.md) · [先試用](#try) · [看示範](#demo) · [如何運作](#architecture) · [驗證與限制](#limits)

**把值得留下的專案決定，帶到下一段對話。**

換了對話或 AI 工具，常得重新交代一次來龍去脈。最難補的往往是「當時為什麼這樣決定」和「後來改過嗎」。Cosmos Memory 讓你把選定的記憶連同來源、狀態和修訂關係留在本機。下次開啟同一專案，就能找到原文，分辨哪一版仍在使用。

**最終原始碼快照** · `0.4.0-rc.9` · Build 4209 · 已停止主動開發與維護

這個開源作品保留程式、測試、合成示範和建置說明，供閱讀、試用與研究。RC9 是最後驗收的候選版。本庫提供原始碼，未提供已簽署或公證的安裝包，也沒有後續版本或支援時程。

**請用新建的合成庫試用。** [RC9](rc9/) 是封存的開發快照。根目錄保留較早的公開 Source Preview，讓既有使用者保有原本的記憶庫與路徑保護。兩條版本線曾分開演進，RC9 未包含部分檢查。請勿接入日常個人庫、正式客戶端或不受信任的匯入來源。[版本差異與適用範圍](rc9/README.md)

<a id="try"></a>
## 先用 Skill 試一筆記憶

在 Apple Silicon Mac 上，從原始碼根目錄執行。驗證環境為 Python 3.12.9 與支援 FTS5 的 SQLite。這個測試會在臨時目錄安裝 Skill、建立測試庫，保存一筆附來源的私人草稿，再讀回並核對專案隔離。完成後自動清除。無需 Desktop、模型或 API 金鑰。

```sh
python3.12 -I -S -B rc9/scripts/test_source_skill.py
```

看到 `"saved_memories": 1` 與 `"temporary_home_unchanged": true` 就完成第一次讀寫。想保留合成試用環境，先從根目錄進入 `rc9`，再依[純來源安裝指南](rc9/docs/user/INSTALL_SKILL_FROM_SOURCE.md#quickstart)分開指定 Skill 和資料庫的位置。指南也說明如何停用及移除。

<a id="demo"></a>
## 一張船票，兩個價格

上次聊到「星港夜航」。這次選定同一個專案，填入前文主題，接著問兩個問題。

1. **票價多少？** 已確認的記錄寫了 150 元，那是紀念照的價格。船票每人 320 元只出現在口頭詢價的草稿中，還要向窗口確認。
2. **幾點集合？** 打開標示的原句，確認晚上七點在南碼頭集合。切到 2D 版本比較，可以看見先前的北碼頭安排已被取代。

![RC9 繁中操作錄影，依序查詢票價、辨別草稿、核對集合時間與兩版決定](docs/demo/rc9/night-sail-zh.gif)

[英文實錄](docs/demo/rc9/night-sail-en.gif) · [兩組示範的來源與範圍](docs/demo/rc9/README.md) · [用合成資料重現讀寫及匯出](docs/demo/rc9/README.md#try)

<a id="architecture"></a>
## 如何運作

**Skill 是主要入口。** 它把明確指定的專案與操作交給 Python Core。Core 讀寫本機 SQLite，保留原文、來源、類型、草稿或確認狀態與關聯。保存決策、事實、假設和待辦前，由使用者選擇要留下的內容。

| 入口 | 能做什麼 |
| --- | --- |
| [Skill 與 CLI](rc9/skills/cosmos-memory/SKILL.md) | 保存草稿、查閱來源、確認內容、連結修訂版本，在新對話唯讀接續。 |
| [MCP](rc9/cosmos-memory/adapters/mcp_runtime.py) · 選配 | 讓支援本機 stdio 的客戶端在指定資料庫及專案呼叫同一套 Core。 |
| [Desktop](rc9/apps/desktop) · 選配 | 整理、檢視、核對草稿、比較版本及管理本機記憶庫。 |
| [3D 記憶宇宙](docs/demo/local12-r2/README.md) · 選配 | 在 Desktop 以星點探索記憶，沿已儲存的關係查看來源。位置是視覺布局，距離不代表語意相似度。連結為較早的合成實錄。 |

不同入口要接續同一份資料，必須明確選定同一個相容庫與專案。Skill 的獨立新庫不會自動連到 Desktop。

## AI 客戶端的實測範圍

以下包含開發期間的歷史驗收。RC9 的跨入口核對使用隔離合成庫，沒有重新執行所有客戶端的正式帳戶流程。

| 客戶端 | 已確認的範圍 |
| --- | --- |
| Codex | 原生工作區 Skill 保存和讀回指定專案記憶。 |
| Claude Desktop | 透過本機 stdio MCP 唯讀核對已保存記錄與版本關係。 |
| Google Antigravity | 原生 Skill 唯讀取得識別碼、來源與草稿狀態等摘要。 |
| Gemini 一般聊天 | 自架 HTTPS MCP 曾作為進階接入途徑。未驗證正式個人庫的遠端接入，本庫不提供代管服務。 |

<a id="limits"></a>
## 驗證與限制

- **召回需要核對。** 依詞彙、雙語別名和修訂關係找候選。系統可能漏掉改述、選錯對象，或只找到主題相關的內容。一次獨立合成評估中，96 道有答案題有 80 道把目標記錄排在第一，44 道逐字標到預定引文。96 道無答案題有 17 道仍標出線索。這些數字只衡量合成資料的檢索與選句，無法代表個人記憶或語言模型的回答表現。
- **資料留在你指定的位置。** SQLite 檔案未加密。交給 AI 的內容可能依客戶端設定傳到外部服務。匯出的 HTML 可包含原文，請先核對內容及分享對象。
- **接續範圍由你提供。** 沒有自動讀取所有歷史聊天、即時跨平台同步或取代平台原生記憶的能力。保存的待辦也不能證明工作已完成。
- **平台有界限。** 純來源安裝以 Apple Silicon macOS 為驗證範圍。其他平台與版本未完整驗證。[開發者建置說明](rc9/docs/developer/MACOS_ARM64_BUILD.md)保留本機建置及依賴核對方式。封裝 Runtime 再散布與正式簽章、公證未完成驗收。

## 專案與授權

Owner 主導構想、產品需求、研究方向與成果驗收。Codex、Gemini 等 AI 協作完成程式實作、測試、工程驗證及文件整理。

專案自有程式碼採 [Apache License 2.0](LICENSE)。請一併閱讀 [NOTICE](NOTICE)、[第三方公告](THIRD_PARTY_NOTICES.md)與[品牌政策](BRAND_POLICY.md)。名稱和標誌另行管理。

[來源清單](PUBLIC_FILES.txt) · [來源鎖](rc9/release/source.macos-arm64.json) · [依賴鎖](rc9/release/dependencies.macos-arm64.json) · [測試與貢獻](CONTRIBUTING.md) · [安全回報](SECURITY.md)
