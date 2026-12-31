# 安裝 Cosmos Memory / Install Cosmos Memory

> RC9 封存說明。僅供新建的合成庫試用，從儲存庫的 `rc9/` 目錄執行。[版本差異](../../README.md)
>
> Archived RC9 instructions. Use a fresh synthetic store only. Run from the repository’s `rc9/` directory. [Scope and limitations](../../README.md#english)

**Cosmos Memory 0.4.0-rc.9 · Build 4209**

[繁體中文](#繁體中文) · [English](#english)

## 繁體中文

已有相容的 Python 且只需要 Skill 時，可[直接從原始碼安裝](INSTALL_SKILL_FROM_SOURCE.md)。

先在 Apple Silicon Mac 依[建置指南](../developer/MACOS_ARM64_BUILD.md)取得本機建置輸出。選擇下表的一種 ZIP，以同一次建置的 `SHA256SUMS.txt` 核對完整 SHA-256，再解壓並執行[共用安裝指令](#install)。本機 App 使用 ad hoc 簽章。

| 安裝形態 | ZIP |
| --- | --- |
| Desktop Only | `Cosmos-Memory-P4-desktop-only-macos-arm64.zip` |
| Skill Only | `Cosmos-Memory-P4-skill-only-macos-arm64.zip` |
| Complete | `Cosmos-Memory-P4-complete-macos-arm64.zip` |

- **Desktop Only** 可直接執行 `./cosmos launch`。首次使用畫面會請你選擇父目錄、命名專案，再批准建立新的 `Cosmos Memory` 子目錄。也可先 `attach` 已獲准使用的相容 Store，再開啟 App。
- **Skill Only** 先依[共用指令](#attach)建庫並綁定，再用支援的 Agent 開啟安裝目錄。Skill 在 `.agents/skills/cosmos-memory`，隨附 Python 在 `payload/python-runtime/bin/python3.12`。
- **Complete** 依[共用指令](#attach)建庫並綁定，執行 `./cosmos launch`，並用支援的 Agent 開啟安裝目錄。也可先在 Desktop 建庫，關閉 App 後用 Desktop 顯示的 Store 目錄執行 `attach`。兩端共用 App 內的 Python。

Codex 與 Antigravity 使用工作區原生 Skill。Claude Desktop 使用本機 stdio MCP。從 Desktop 的「連接 AI」選擇 Claude Desktop，核對專案與設定預覽，批准後由你重啟客戶端。接入方式見[產品首頁](../../../README.md)。[合成資料示範](../demo/QUICK_DEMO.md)

### 更新後開啟原記憶庫

若畫面顯示正在檢查，請留意 macOS 的資料夾存取提示。只在確認要讓此 App 存取原資料夾後允許。檢查最多等候 120 秒，等待期間只發出一次唯讀請求。逾時可能與授權或磁碟回應有關，單靠逾時無法判斷資料是否損壞。

- 若存取遭拒，請檢查「系統設定」中的「隱私權與安全性」與「檔案與檔案夾」，並確認磁碟已連線。若其他用戶端正在寫入，請等它完成。
- 排除原因後，按「唯讀重新檢查」即可在同一視窗開啟原庫。重查不會改寫記憶庫、重建資料、重送先前操作或清除未確認的寫入結果。Desktop 在自己的設定目錄以 `diagnostics/startup-v1.json` 記錄最近一次檢查與最近一次失敗的代碼、原因、時間、耗時和觸發方式，供排查使用。
- 若識別資料不符、驗證失敗或日誌格式不支援，保留資料庫、日誌和管理目錄，勿手動刪檔。只有確認需要復原時才會提供獨立的批准流程。遇到 `UNKNOWN`，先核對結果。

## English

If you have compatible Python and only need the Skill, [install it directly from source](INSTALL_SKILL_FROM_SOURCE.md#english).

On an Apple Silicon Mac, follow the [build guide](../developer/MACOS_ARM64_BUILD.md#english) to produce local build output. Choose one ZIP below and verify its full SHA-256 using the `SHA256SUMS.txt` from that build. Extract it and run the [shared installation commands](#install). Local app bundles use ad hoc signatures.

| Mode | ZIP |
| --- | --- |
| Desktop Only | `Cosmos-Memory-P4-desktop-only-macos-arm64.zip` |
| Skill Only | `Cosmos-Memory-P4-skill-only-macos-arm64.zip` |
| Complete | `Cosmos-Memory-P4-complete-macos-arm64.zip` |

- **Desktop Only** can start directly with `./cosmos launch`. In first use, select a parent directory, name your project, and approve creation of a new `Cosmos Memory` subdirectory. You can also attach an authorized compatible store before launching.
- **Skill Only** uses the [shared commands](#attach) to create and attach a store. Open the installation directory as the workspace in your agent. The Skill lives at `.agents/skills/cosmos-memory` and the bundled Python at `payload/python-runtime/bin/python3.12`.
- **Complete** uses the [shared commands](#attach) to create and attach a store. Launch Desktop with `./cosmos launch` and open the installation directory in your agent. You can also create the store in Desktop first, quit the app, and pass the displayed store directory to `attach`. Both clients share the Python runtime inside the app.

Codex and Antigravity use the native workspace Skill. Claude Desktop uses local stdio MCP. In Desktop, open **Connect AI**, choose Claude Desktop, review the project and proposed configuration, then approve and restart the client. See the [product README](../../../README.en.md) for connection options. [Synthetic-data demo](../demo/QUICK_DEMO.md#english)

### Opening an existing store after an update

While Desktop checks your store, look for a macOS folder access prompt. Grant access only if you recognize the app and intended folder. Desktop waits up to 120 seconds for one read. A timeout can reflect a delayed permission prompt or disk response. It does not establish that the store is damaged.

- For denied access, check **Files & Folders** under **System Settings → Privacy & Security** and confirm the volume is connected. If another client is writing, wait for it to finish.
- Choose **Read-only recheck** to open the same store in the current session. The check leaves the store unchanged, preserves uncertain write outcomes and never replays a write. Desktop records the last check and last failure in its own profile at `diagnostics/startup-v1.json`. Each entry contains a code, reason, time, duration and trigger.
- If identity or integrity checks fail, or the journal format is unsupported, preserve the database, journal files and management directory together. Recovery requires separate approval when offered. Inspect any `UNKNOWN` result before taking further action.

## Install

在 ZIP 所在目錄核對摘要。若三份 ZIP 都在同一目錄，可一次驗證整份清單。 / Verify the digest in the ZIP directory. With all three ZIPs present, you can check the entire list at once.

```sh
shasum -a 256 Cosmos-Memory-P4-complete-macos-arm64.zip
# Compare the full digest with the matching entry in SHA256SUMS.txt.
# With all three archives available:
shasum -a 256 -c SHA256SUMS.txt
```

解壓所選成品後，在該目錄驗證並安裝。安裝目錄及 Store 都使用新路徑，並分開存放。 / After extracting your selection, verify and install from its extracted directory. Use separate new paths for the installation and store.

```sh
BASE_DIR="$(cd "$HOME" && pwd -P)"
INSTALL="$BASE_DIR/Cosmos-P4"
STORE="$BASE_DIR/Cosmos-P4-Store"
PROJECT="My Project"
./cosmos verify &&
  ./cosmos install --destination "$INSTALL" &&
  cd "$INSTALL"
```

## Attach

新建 Store 時，先確認位置，再使用 `--approve`。已有獲准使用且狀態為 `READY` 的相容 Store 時，將 `STORE` 設為包含 `memory.sqlite3` 的目錄、`PROJECT` 設為現有專案名，再從 `attach` 開始。接入前結束 Desktop。 / Confirm the location before adding `--approve` for a new store. For an existing authorized, compatible `READY` store, set `STORE` to the directory containing `memory.sqlite3`, set `PROJECT` to an existing project, and start at `attach`. Quit Desktop before attaching.

```sh
./cosmos init --store-dir "$STORE" --project "$PROJECT" --approve &&
  ./cosmos attach --store-dir "$STORE" &&
  ./cosmos status --store-dir "$STORE" --project "$PROJECT"
```

`status` 會顯示 Store 狀態。含 Skill 的安裝會核對 Store ID 與 Generation；接上後，`./cosmos verify` 也會核對 Skill 檔案與安裝清單。 / `status` displays store health. Skill installations also verify the Store ID and Generation. After attachment, `./cosmos verify` checks the installed Skill files and manifest.

## Recovery when the lease file is missing

受管理 Store 的操作 lease 目錄存在但缺少 `owner.lock` 時，Store 會提示需要復原，產品會拒絕就地復原，並可能顯示 `STORE_PATH_MISSING`。停止 Desktop 與所有連入該 Store 的 Agent 寫入，保留整個 Store 目錄、管理資料與既有備份。先核對 `status`，透過私下管道向維護者提供已去識別的錯誤代碼。保留現有 lease，請勿自行重建鎖檔、修改 Generation 或重送 `UNKNOWN` 的操作。經 Owner 批准後，可在獨立位置核對先前已驗證的備份。

If a managed store has an operation lease directory with a missing `owner.lock`, status reports that recovery is required. The product refuses in-place recovery and may return `STORE_PATH_MISSING`. Stop Desktop and agent writes to that store and preserve the entire store directory, its management files, and existing backups. Check `status` and share only redacted error codes with a maintainer through a private channel. Leave the lease in place, including its missing file, and keep the generation unchanged. Inspect an `UNKNOWN` outcome before any retry. A previously verified backup can be assessed in a separate location with the owner's approval.

## Uninstall and restore

先結束使用此安裝的 Desktop 與 Agent，再指定同一磁碟上尚不存在的封存路徑。這會移出安裝與設定，外部 Store 留在原位置。 / Quit Desktop and any agent using the installation, then pick a new retirement path on the same volume. This moves the installation and its settings aside and preserves the external store.

```sh
./cosmos uninstall --retire-to "$BASE_DIR/Cosmos-P4-Retired" --approve
```

要還原，將封存目錄移回原安裝路徑，再執行 `./cosmos verify` 與同一 Store 的 `status`。 / To restore, move the retired directory back to its original installation path and rerun `./cosmos verify` and `status` for the same store.
