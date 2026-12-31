# 自備 Python 的純來源 Skill 安裝 / Install the Skill from source with your Python

> RC9 封存說明。僅供新建的合成庫試用，從儲存庫的 `rc9/` 目錄執行。[版本差異](../../README.md)
>
> Archived RC9 instructions. Use a fresh synthetic store only. Run from the repository’s `rc9/` directory. [Scope and limitations](../../README.md#english)

**Cosmos Memory 0.4.0-rc.9 · Build 4209**

[繁體中文](#繁體中文) · [English](#english) · [安裝指令 / Commands](#quickstart)

## 繁體中文

使用自備的 Python 3.12 與內建的 `sqlite3`。SQLite 必須支援 FTS5，下面的指令會先檢查。此流程經 Apple Silicon macOS、Python 3.12.9 與 SQLite 3.45.3 驗證。其他作業系統與 Python 版本尚未驗收。Skill 安裝、初始建庫與命令列讀寫都可在本機完成，無須下載 Python 套件、啟動 Desktop 或連線至雲端服務。若你另接 AI 客戶端，請依其執行與資料處理方式決定分享範圍。

在來源樹根目錄執行[共用指令](#quickstart)。`WORKSPACE` 是安裝目錄，`STORE` 是資料存放目錄。先確認你已選擇新的 Skill 目的路徑與尚不存在的 Store。兩者須使用沒有符號連結的絕對路徑。`location` 顯示選定位置，核對後再執行 `init`。此流程建立獨立的本機 portable Store。請勿沿用既有記憶庫。此流程不會遷移或取代 Desktop 的 Store。

`remember` 會保存一筆 private Draft。`list --brief` 回傳 ID 與中繼資料，`context` 在指定專案執行本機詞彙召回。你可用 `show --project "$PROJECT" --id` 加上實際 ID 讀取該筆正文。以 Agent 工作區使用時，開啟 `WORKSPACE` 並明確指示使用同一個 Python 與 `--data-dir`。移除 Skill 時，先結束使用它的 Agent，再處理該工作區內的 Skill 安裝目錄。Store 在另一個位置，可獨立保留。

直接執行 Skill 或 MCP 時，在 Python 與腳本路徑之間加上 `-I -S -B`。使用封裝版隨附的 Python 時請務必保留這些參數。Python 可能在執行腳本前就產生標準函式庫的快取檔，導致套件驗證失敗，影響啟動。

### 在新對話接續已選專案

先明確選擇一個專案。用 `handoff --project "$PROJECT"` 或正式 MCP 的 `cosmos_handoff` 唯讀查詢。它會優先列出已確認決策與任務紀錄，也會標明草稿、衝突或分支。任務紀錄無法證明完成進度。工具不會自行保存摘要、擴大範圍或擷取聊天。

`context` 與 `cosmos_recall` 預設以雙語詞彙、片段與已保存的取代關係尋找候選證據。`related` 不表示取代。跨對話追問已知主題時，保留原問題在 `--query`（MCP 為 `query`），另以選填 `--topic-hint "<前文主題>"`（MCP 為 `topic_hint`，1 至 120 字元且不含控制字元）明示主題，不自動讀取其他聊天，也不可與記憶 ID、`handoff`、`--legacy` 或分類篩選並用。用 `--history` 檢視歷史，或以 `--legacy` 使用舊的字面檢索。分類旗標保留精確標籤預覽。每頁預設 6,000 字元，可選 1,000 至 64,000 字元。若 `next_cursor` 有值，保留原專案、查詢、前文主題和篩選條件，使用 `--cursor <next_cursor> --page-token <next_page_token>` 讀下一頁。MCP 使用 `cursor` 和 `page_token`。只傳游標無法偵測跨頁變動。遇到 `SOURCE_CHANGED_REVIEW_AGAIN` 請捨棄舊頁並從頭查詢。若有下一頁但沒有驗證碼，請增加字元預算後從頭查詢。過長項目見 `skipped_memory_ids`，可用 `show` 逐筆核對。查無結果或細節無證據時應保留未知。

## English

Bring Python 3.12 with the standard `sqlite3` module and SQLite FTS5 support. The commands check these requirements first. This route was verified on Apple Silicon macOS with Python 3.12.9 and SQLite 3.45.3. Other operating systems and Python versions have yet to be verified. Installing the Skill, initializing the store, and using the CLI run locally without Python package downloads, Desktop, or a cloud service. If you connect a separate AI client, consider how that client runs and handles the data it receives.

Run the [shared commands](#quickstart) from the root of the source tree. Use `WORKSPACE` for the installation and `STORE` for the data. Choose a new Skill destination and a store directory that does not exist. Both must be absolute paths without symlinks. Use `location` to review the target before you run `init`. This route creates a separate local portable store. Do not reuse an existing store. This route does not migrate or replace a Desktop store.

`remember` saves a private draft. `list --brief` returns IDs and metadata. `context` runs local lexical retrieval for the selected project. To read one record in full, use `show --project "$PROJECT" --id` followed by its actual ID. To work through an agent, open `WORKSPACE` and explicitly instruct it to use the same interpreter and `--data-dir`. Before removing the Skill, close any agent using it. The store is in a separate directory and can be kept independently.

When running the Skill or MCP directly, put `-I -S -B` between Python and the script path. Always include these flags with the bundled Python. Standard library caches created before the script starts can prevent package verification and launch.

### Continue an explicitly selected project

Use `handoff --project "$PROJECT"` or the runtime MCP tool `cosmos_handoff` for a read-only review of saved decisions and tasks. Check draft, branch and conflict warnings. A saved task does not establish progress. Handoff never saves a summary, reads unrelated projects or collects conversations.

`context` and `cosmos_recall` use bilingual lexical aliases, text fragments and saved supersession links. A related note does not replace a decision. For a follow-up question on a known subject, keep the question in `--query` (MCP `query`) and pass `--topic-hint "<prior topic>"` (MCP `topic_hint`, 1 to 120 characters without control characters); it never reads other chats and cannot be combined with a Memory ID, `handoff`, `--legacy`, or classification filters. Choose `--history` to include old versions or `--legacy` to use the original lexical route. Classification flags keep their exact-tag preview. The default page budget is 6,000 characters, configurable from 1,000 to 64,000. When `next_cursor` is present, keep the same project, filters, query and topic hint. Pass `--cursor <next_cursor> --page-token <next_page_token>` or use `cursor` and `page_token` in MCP. A cursor by itself cannot detect changes between pages. On `SOURCE_CHANGED_REVIEW_AGAIN`, discard earlier pages and restart. If a nonfinal page has no token, increase the budget and restart. Use `show` for oversized entries in `skipped_memory_ids`. Leave unsupported answers unknown.

## Quickstart

對應你的環境，先替換 Python 或目錄路徑。分段執行並核對回應。範例只寫入合成資料。 / Adjust the Python or directory paths if needed. Run one block at a time and check the output. The example writes synthetic data only.

```sh
PYTHON="$(command -v python3.12)"
"$PYTHON" -I -S -B - <<'PYTHON_CHECK'
import sqlite3
import sys

if sys.version_info[:2] != (3, 12):
    raise SystemExit("Use Python 3.12")
with sqlite3.connect(":memory:") as db:
    db.execute("CREATE VIRTUAL TABLE health USING fts5(body)")
print(sqlite3.sqlite_version)
PYTHON_CHECK
```

檢查通過後再安裝。 / Continue when the check succeeds.

```sh
BASE="$(cd "$HOME" && pwd -P)"
WORKSPACE="$BASE/Cosmos Skill Example"
STORE="$BASE/Cosmos Skill Example Store"
SKILL="$WORKSPACE/.agents/skills/cosmos-memory"
PROJECT="Synthetic source example"

"$PYTHON" -I -S -B scripts/install_runtime_skill.py --destination "$SKILL"
"$PYTHON" -I -S -B "$SKILL/scripts/memory.py" --data-dir "$STORE" location
```

確認 `location` 顯示你選的 Store 且 `initialized` 為 `false` 後，再建立新庫。 / Confirm that `location` points to the intended store and reports `initialized` as `false` before creating it.

```sh
"$PYTHON" -I -S -B "$SKILL/scripts/memory.py" --data-dir "$STORE" init
"$PYTHON" -I -S -B "$SKILL/scripts/memory.py" --data-dir "$STORE" remember \
  --project "$PROJECT" --title "Synthetic checkpoint" \
  --content "The orbit review uses synthetic notes." \
  --source "synthetic:source-install-example"
"$PYTHON" -I -S -B "$SKILL/scripts/memory.py" --data-dir "$STORE" list --project "$PROJECT" --brief
"$PYTHON" -I -S -B "$SKILL/scripts/memory.py" --data-dir "$STORE" context --project "$PROJECT" --query "orbit review"
"$PYTHON" -I -S -B "$SKILL/scripts/memory.py" --data-dir "$STORE" context --project "$PROJECT" --topic-hint "orbit review" --query "What notes does it use?"
```

若要從本機 ZIP 取得隨附 Runtime，請參閱[封裝版安裝](INSTALL_MACOS_ARM64.md)。 / To use a bundled runtime from a locally built ZIP, see the [package installation guide](INSTALL_MACOS_ARM64.md#english).

## 停用與移除 · Disconnect and remove

關閉使用這份 Skill 的工作階段。若曾另行加入 MCP，先在該客戶端移除對應的 Cosmos Memory 伺服器條目，保留其他服務及整份共享設定。依上方範例，在 Finder 核對 `WORKSPACE/.agents/skills/cosmos-memory` 是本次安裝，僅將該資料夾移到垃圾桶。資料目錄 `STORE` 獨立存在。若要保留記憶，請連同管理檔與備份保留整個目錄。移除程式不會讓 Git 還原個人資料。已自行建置套件者請另看[封裝版移除與還原](INSTALL_MACOS_ARM64.md)。

Close sessions using this Skill. If you registered MCP separately, remove only the Cosmos Memory server entry in that client and keep the rest of the shared configuration. In Finder, verify that `WORKSPACE/.agents/skills/cosmos-memory` is the installation you created, then move only that folder to the Trash. Keep the separate `STORE` directory, including its management files and backups, to retain memories. Git cannot recover your personal data. For a local package build, see [package removal and restoration](INSTALL_MACOS_ARM64.md#english).
