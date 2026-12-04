# 從來源建置 macOS arm64 套件 / Build macOS arm64 packages from source

[繁體中文](#繁體中文) · [English](#english) · [共用指令 / Commands](#build-and-test)

## 繁體中文

建置使用此來源快照、官方 Electron 45.0.0 darwin-arm64 ZIP 與官方 CPython 3.12.9 macOS 安裝套件。[依賴鎖定清單](../../release/dependencies.macos-arm64.json)列出官方來源與固定 SHA-256。將兩個下載檔放在原始碼或建置輸出以外的目錄。建置器會先核對輸入及來源完整性，再在暫存工作目錄封裝。建置入口直接讀取來源樹內檔案。

`core_revision` 的 `local.13-r1` 表示產品沿用的 Core 系列。請以 Git 提交與來源鎖 SHA-256 識別實際建置來源。Skill manifest 中沿用 v1 命名的 `frozen_*_sha256` 欄位記錄當次封裝的產品檔案。歷史研究驗收各自保留在原提交。

使用原生 arm64 的 Apple Silicon Mac 與 macOS 命令列工具。下方指令使用命令列工具的 `/usr/bin/python3` 從官方套件解出可搬移的 CPython 3.12.9 作為建置工具，保留既有的系統安裝。產品來源測試另需 Node 24。編譯、封裝與驗收請使用獨立的來源副本與合成 Store。同一台 Mac 的乾淨目錄驗收與另一台乾淨 Mac 的安裝驗收分開記錄。

## English

The inputs are this source snapshot, the official Electron 45.0.0 darwin-arm64 ZIP, and the official CPython 3.12.9 macOS installer package. The [dependency lock](../../release/dependencies.macos-arm64.json) records the official sources and pinned SHA-256 digests. Save the two downloads outside the source and output directories. The builder checks input and source integrity before packaging in a temporary directory. The builder reads source files directly from this tree.

The `core_revision` value `local.13-r1` identifies the Core lineage. Use the Git commit and source lock SHA-256 to identify the exact build inputs. The Skill manifest keeps the v1 `frozen_*_sha256` field names and hashes the product files packaged by that install. Historical research evidence stays with its original commits.

Use a native arm64 shell and the macOS command-line tools on Apple Silicon. The commands use the command-line tools’ `/usr/bin/python3` to prepare a relocatable CPython 3.12.9 from the official installer in a temporary directory. Source tests also use Node 24. Run from a separate source copy with a disposable synthetic store for acceptance. Track isolated-directory acceptance on one Mac separately from installation on a second clean Mac.

## Build and test

在來源根目錄執行。將 `INPUTS` 改為下載目錄的絕對路徑。 / Run from the source root. Set `INPUTS` to the absolute path of the download directory.

```sh
# Check the dependency lock before downloading and confirm the hashes.
cat release/dependencies.macos-arm64.json
INPUTS=/absolute/path/to/pinned-inputs
ELECTRON_ZIP="$INPUTS/electron-v45.0.0-darwin-arm64.zip"
PYTHON_PKG="$INPUTS/python-3.12.9-macos11.pkg"
shasum -a 256 "$ELECTRON_ZIP" "$PYTHON_PKG"

WORK="$(mktemp -d /private/tmp/cosmos-p4-build.XXXXXX)"
/usr/bin/python3 -I -S -B scripts/p2/python_runtime.py \
  --python-pkg "$PYTHON_PKG" \
  --output "$WORK/bootstrap" \
  --license-output "$WORK/PYTHON-LICENSE.txt"
BUILD_PYTHON="$WORK/bootstrap/bin/python3.12"

COSMOS_TEST_PYTHON="$BUILD_PYTHON" ./scripts/test_product.sh
COSMOS_TEST_PYTHON="$BUILD_PYTHON" ./scripts/test_product.sh --loopback

"$BUILD_PYTHON" -I -S -B scripts/p2/build.py \
  --electron-zip "$ELECTRON_ZIP" \
  --python-pkg "$PYTHON_PKG" \
  --output "$WORK/artifacts"
(cd "$WORK/artifacts" && shasum -a 256 -c SHA256SUMS.txt)
"$BUILD_PYTHON" -I -S -B scripts/p2/acceptance.py \
  --artifacts "$WORK/artifacts" \
  --receipt "$WORK/acceptance.json"
printf 'Build and acceptance output: %s\n' "$WORK"
```

產品測試使用隔離的環境。可用 `COSMOS_TEST_PYTHON` 和 `COSMOS_TEST_NODE` 選擇 Python 與 Node 的絕對路徑。 / The product test runner isolates its environment. Use `COSMOS_TEST_PYTHON` and `COSMOS_TEST_NODE` to select absolute paths to the interpreters.

`--loopback` 使用本機短暫的合成 HTTP 測試服務。Python 的選配 NumPy PCA 測試會在缺少 NumPy 時標示跳過。 / `--loopback` uses short-lived synthetic HTTP fixtures on the local loopback interface. The optional NumPy PCA checks are skipped when NumPy is unavailable.

本機建置輸出含 Desktop Only、Skill Only、Complete 三個 ZIP、`SHA256SUMS.txt` 與 `BUILD.json`。解壓後的 `CANDIDATE.json` 用於核對封裝內容。驗收涵蓋安裝、首次建庫、綁定、完整性檢查及可回復卸載，並由 Complete 寫入一筆合成草稿、核對同一 Store 讀回。交付時使用實際驗收 ZIP 對應的 SHA-256。

Local build output contains Desktop Only, Skill Only, and Complete ZIPs, `SHA256SUMS.txt`, and `BUILD.json`. Each extracted package has a `CANDIDATE.json` for verifying its contents. Acceptance covers installation, first-use store creation, binding, integrity checks, and reversible uninstall. Complete writes a synthetic draft and checks that the same store returns it. Use the SHA-256 for the exact archive that passed acceptance.

## 發行審查 / Distribution review

本機建置使用 ad hoc 簽章。正式散布二進位前，逐包核對第三方公告、元件再散布權與適用的對應來源義務。含 App 的成品需驗證 Developer ID 簽章與公證，並在乾淨 Apple Silicon Mac 驗收實際下載成品。Skill Only 依其實際 Runtime 與交付格式驗收。對最終簽署成品重新計算 SHA-256。

Local builds use ad hoc signatures. Before distributing binaries, review each package for third-party notices, redistribution rights, and applicable corresponding-source obligations. For app bundles, verify Developer ID signing and notarization and test the downloaded artifact on a clean Apple Silicon Mac. Review Skill Only according to its actual runtime and delivery format. Regenerate the SHA-256 digests for the final signed artifacts.

[逐包第三方公告 / Third-party notices](../../THIRD_PARTY_NOTICES.md)
