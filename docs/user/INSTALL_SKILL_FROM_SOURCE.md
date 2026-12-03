# 自備 Python 的純來源 Skill 安裝 / Install the Skill from source with your Python

[繁體中文](#繁體中文) · [English](#english) · [安裝指令 / Commands](#quickstart)

## 繁體中文

使用自備的 Python 3.12 與內建的 `sqlite3`。SQLite 必須支援 FTS5，下面的指令會先檢查。此流程經 Apple Silicon macOS、Python 3.12.9 與 SQLite 3.45.3 驗證。其他作業系統與 Python 版本尚未驗收。Skill 安裝、初始建庫與命令列讀寫都可在本機完成，無須下載 Python 套件、啟動 Desktop 或連線至雲端服務。若你另接 AI 客戶端，請依其執行與資料處理方式決定分享範圍。

在來源樹根目錄執行[共用指令](#quickstart)。`WORKSPACE` 是安裝目錄，`STORE` 是資料存放目錄。先確認你已選擇新的 Skill 目的路徑與尚不存在的 Store。兩者須使用沒有符號連結的絕對路徑。`location` 顯示選定位置，核對後再執行 `init`。此流程建立獨立的本機 portable Store。已有相容 Store 時，先核對位置與使用授權，再重用該路徑。此流程不會遷移或取代 Desktop 的 Store。

`remember` 會保存一筆 private Draft。`list --brief` 回傳 ID 與中繼資料，`context` 在指定專案執行本機詞彙召回。你可用 `show --project "$PROJECT" --id` 加上實際 ID 讀取該筆正文。以 Agent 工作區使用時，開啟 `WORKSPACE` 並明確指示使用同一個 Python 與 `--data-dir`。移除 Skill 時，先結束使用它的 Agent，再處理該工作區內的 Skill 安裝目錄。Store 在另一個位置，可獨立保留。

## English

Bring Python 3.12 with the standard `sqlite3` module and SQLite FTS5 support. The commands check these requirements first. This route was verified on Apple Silicon macOS with Python 3.12.9 and SQLite 3.45.3. Other operating systems and Python versions have yet to be verified. Installing the Skill, initializing the store, and using the CLI run locally without Python package downloads, Desktop, or a cloud service. If you connect a separate AI client, consider how that client runs and handles the data it receives.

Run the [shared commands](#quickstart) from the root of the source tree. Use `WORKSPACE` for the installation and `STORE` for the data. Choose a new Skill destination and a store directory that does not exist. Both must be absolute paths without symlinks. Use `location` to review the target before you run `init`. This route creates a separate local portable store. For an existing compatible store, verify its path and your authorization before reusing it. This route does not migrate or replace a Desktop store.

`remember` saves a private draft. `list --brief` returns IDs and metadata. `context` runs local lexical retrieval for the selected project. To read one record in full, use `show --project "$PROJECT" --id` followed by its actual ID. To work through an agent, open `WORKSPACE` and explicitly instruct it to use the same interpreter and `--data-dir`. Before removing the Skill, close any agent using it. The store is in a separate directory and can be kept independently.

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
```

若要從本機 ZIP 取得隨附 Runtime，請參閱[封裝版安裝](INSTALL_MACOS_ARM64.md)。 / To use a bundled runtime from a locally built ZIP, see the [package installation guide](INSTALL_MACOS_ARM64.md#english).
