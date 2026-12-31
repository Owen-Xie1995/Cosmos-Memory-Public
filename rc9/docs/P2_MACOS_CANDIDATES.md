# Cosmos Memory｜Apple Silicon 本機安裝 / Local installation

> RC9 封存說明。僅供新建的合成庫試用，從儲存庫的 `rc9/` 目錄執行。[版本差異](../README.md)
>
> Archived RC9 instructions. Use a fresh synthetic store only. Run from the repository’s `rc9/` directory. [Scope and limitations](../README.md#english)

| 套件 / Package | 內容 / Contents |
| --- | --- |
| Desktop Only | 桌面 App 與隨附 CPython / Desktop app and bundled CPython |
| Skill Only | 工作區 Skill 與隨附 CPython / Workspace Skill and bundled CPython |
| Complete | 桌面與 Skill 共用同一份 Store 與 Runtime / Desktop and Skill share one store and runtime |

本指南適用於在 Apple Silicon Mac 上從來源建置的 ZIP。用同一次建置的 `SHA256SUMS.txt` 核對該 ZIP 再解壓。本機 App 使用 ad hoc 簽章。 / This guide applies to ZIPs built locally from source on an Apple Silicon Mac. Verify the ZIP against the matching `SHA256SUMS.txt` from that build before extraction. Local builds use ad hoc signatures.

## Install

在解壓後目錄執行。安裝位置應為新目錄，Store 放在另一個位置。 / Run from the extracted directory. Use a new installation path and keep the store in a separate directory.

```sh
BASE_DIR="$(cd "$HOME" && pwd -P)"
INSTALL="$BASE_DIR/Cosmos-P4"
STORE="$BASE_DIR/Cosmos-P4-Store"
PROJECT="My Project"
./cosmos verify &&
  ./cosmos install --destination "$INSTALL" &&
  cd "$INSTALL"
```

## Set up the store / 建庫與綁定

先確認新 Store 的位置再批准。若已有獲准使用且狀態為 `READY` 的相容 Store，將 `STORE` 設為其目錄、`PROJECT` 設為既有專案名稱，再從 `attach` 開始。 / Confirm the new store location before granting approval. For an existing authorized compatible `READY` store, set `STORE` to its directory, choose an existing `PROJECT`, and start at `attach`.

```sh
./cosmos init --store-dir "$STORE" --project "$PROJECT" --approve &&
  ./cosmos attach --store-dir "$STORE" &&
  ./cosmos status --store-dir "$STORE" --project "$PROJECT"
```

- Desktop Only 或 Complete 使用 `./cosmos launch` 開啟 App。Desktop 也能在首次使用畫面建庫；建好後先結束 App，再執行 `attach`。 / Launch Desktop Only or Complete with `./cosmos launch`. Desktop can also create the store in its first-use screen. Quit Desktop before running `attach`.
- Skill Only 或 Complete 以安裝目錄作為 Agent 工作區。Skill 在 `.agents/skills/cosmos-memory`。接上後，`./cosmos verify` 會核對已安裝的 Skill 檔案及清單。 / Use the installation directory as the agent workspace for Skill Only or Complete. The Skill lives at `.agents/skills/cosmos-memory`. After attachment, `./cosmos verify` checks the installed Skill files and manifest.

## Uninstall and restore / 解除安裝與復原

結束 App 和 Agent，選擇同一磁碟上尚未存在的封存目錄。解除安裝會移出安裝與設定，外部 Store 留在原處。 / Quit the app and agent. Choose a new retirement path on the same volume. Uninstall moves the installation and settings aside and preserves the external store.

```sh
./cosmos uninstall --retire-to "$BASE_DIR/Cosmos-P4-Retired" --approve
```

還原時將封存目錄原樣移回安裝路徑，並執行 `./cosmos verify`。 / To restore, move the directory back to the original installation path and run `./cosmos verify`.
