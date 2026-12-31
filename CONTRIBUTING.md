# 貢獻指南 / Contributing

> 主動開發與維護已停止。以下保留既有流程，無法承諾審查、回覆或修補時程。
>
> Active development and maintenance have ended. The process below is retained for reference. Review, response and fixes are not guaranteed.

[繁體中文](#繁體中文) · [English](#english) · [測試 / Tests](#checks)

## 繁體中文

以小範圍變更說明使用情境、預期行為和驗證結果。變更使用者流程時，一併更新繁體中文及英文說明。涉及安全問題時，請依[安全回報](SECURITY.md)使用私人管道。

- 在獨立工作目錄使用合成資料。提交前檢查測試輸出、範例及新增檔案，排除私人 SQLite、使用者資料、本機綁定、認證資訊、工作紀錄及套件產物。
- 新增第三方程式碼或素材時，附上來源、確切版本、再散布條款及必要公告。自有程式碼依 [Apache-2.0](LICENSE)，品牌與圖稿依[品牌說明](BRAND_POLICY.md)管理。
- 更新來源樹的檔案路徑時，同步更新 [PUBLIC_FILES.txt](PUBLIC_FILES.txt)；若調整鎖定的建置輸入，一併更新對應清單與校驗值。[來源建置指南](docs/developer/MACOS_ARM64_BUILD.md)

## English

Keep changes focused and describe the use case, expected behavior, and verification. For user-facing changes, update the Traditional Chinese and English instructions together. Report security issues through a private channel as described in the [security policy](SECURITY.md).

- Work in an isolated directory with synthetic data. Review test output, examples, and new files before committing. Keep private SQLite files, user data, local bindings, credentials, work records, and package outputs out of Git.
- For new third-party code or artwork, provide its origin, exact version, redistribution terms, and required notices. Project-owned code uses [Apache-2.0](LICENSE). See the [brand policy](BRAND_POLICY.md) for marks and artwork.
- Update [PUBLIC_FILES.txt](PUBLIC_FILES.txt) when paths in the source tree change. For changes to locked build inputs, update the relevant manifest and checksum. [Build guide](docs/developer/MACOS_ARM64_BUILD.md#english)

## Checks

根目錄檢查同時核對兩份來源鎖。下方產品測試以既有 Source Preview 為範圍。RC9 試用請見[封存指南](rc9/README.md)。

The root verification script checks both source locks. The product tests below target the existing Source Preview. See the [archive guide](rc9/README.md#english) to try RC9.

從 macOS arm64 的 Git 工作目錄根目錄執行，使用 Python 3.12.9 與 Node 24.14.1。先把準備提交的檔案變更加入 Git 索引。Loopback 測試僅在本機運作。 / Run from the root of a macOS arm64 Git checkout with Python 3.12.9 and Node 24.14.1. Stage the intended file changes first. Loopback tests only use the local host.

```sh
export COSMOS_TEST_PYTHON="$(command -v python3.12)"
export COSMOS_TEST_NODE="$(command -v node)"
"$COSMOS_TEST_PYTHON" -I -S -B scripts/verify_public_source.py
"$COSMOS_TEST_PYTHON" -I -S -B scripts/test_source_skill.py
./scripts/test_product.sh
./scripts/test_product.sh --loopback
```
