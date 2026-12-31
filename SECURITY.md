# 安全回報 / Security reporting

> 主動開發與維護已停止。以下保留既有流程，無法承諾審查、回覆或修補時程。
>
> Active development and maintenance have ended. The process below is retained for reference. Review, response and fixes are not guaranteed.

[繁體中文](#繁體中文) · [English](#english)

## 繁體中文

本說明適用於此來源預覽及其本機建置。已驗證的純來源 Skill 環境是 Apple Silicon macOS 上的 Python 3.12.9 與具備 FTS5 的 SQLite。[版本與使用範圍](docs/user/INSTALL_SKILL_FROM_SOURCE.md#繁體中文)

若儲存庫的 **Security and quality** 頁面提供 **Report a vulnerability**，請使用該私人回報表單。若沒有表單，請透過已知的私下聯絡方式找維護者，或在 Issue 只詢問私人聯絡管道。提供版本或提交、作業系統、受影響功能、可用合成資料重現的步驟及可能影響。回報前請移除私人記憶、SQLite 檔案、認證資訊、完整本機路徑及客戶端設定。詳細資訊留在私人管道。[GitHub 私人回報說明](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

SQLite 記憶庫在本機以未加密檔案儲存。若你讓 Agent 或 MCP 客戶端接入，請核對你批准的資料庫與專案範圍，並依客戶端的資料處理方式決定可分享的內容。

## English

This policy covers this source preview and local builds from it. The source-only Skill was verified on Apple Silicon macOS with Python 3.12.9 and SQLite with FTS5. [Compatibility and scope](docs/user/INSTALL_SKILL_FROM_SOURCE.md#english)

Use **Report a vulnerability** under the repository's **Security and quality** tab if it offers a private reporting form. Otherwise, use a known private maintainer contact or open an issue asking only for a private channel. Include the version or commit, operating system, affected feature, steps using synthetic data, and likely impact. Remove private memories, SQLite files, credentials, full local paths, and client settings from the report. Share details in the private channel. [GitHub private reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

The SQLite store is an unencrypted local file. When connecting an agent or MCP client, review the store and project scope you approve, then decide what to share under the client's data-handling terms.
