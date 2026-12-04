# local.12 R2 真實操作 Demo / Recorded local.12 R2 walkthrough

[繁體中文](#繁體中文) · [English](#english)

## 繁體中文

2026-10-28 錄製，使用隔離「星港計畫」合成資料及實際 Electron／Core／Skill。

| 素材 | 實際內容 |
| --- | --- |
| [overview.png](overview.png) | 預設一般模式、五個主要入口與合成記憶 |
| [universe.png](universe.png) | 保存前的真實 3D 宇宙，指定專案 6 筆 |
| [walkthrough.gif](walkthrough.gif) | 14.32 秒、12 幀：一般模式 → 宇宙 → 保存及自動更新 → 獨立讀回 → 開發者模式 |
| [developer.png](developer.png) | 同庫實際 Snapshot、權限與唯讀診斷入口 |
| [provenance.json](provenance.json) | Memory ID、來源、結果、每幀與媒體 SHA256 |

### 展示如何解讀

- 分析內容由**本次已授權的 Codex 開發對話**撰寫，錄製程序透過真正 Skill／Core 保存 Draft、提交分類及核准保存分類；錄製程序沒有呼叫另一個模型。
- 寫入只發生在新建的獨立合成副本：總數 7 → 8，星港專案 6 → 7，關係 1 → 2。等待實際新 Memory ID 出現在 GUI 後擷取，沒有按重新讀取。
- 後續使用**另一個獨立 Skill 程序**，依 ID 讀回來源與已保存分類。這驗證工具程序接續，**不是新的原生 Codex／Claude 對話**。
- 新記憶 `star-ac232dcc1c81`，來源 `synthetic:local12-r2/recorded-demo/current-codex`。一般模式隱藏識別資訊；同筆記憶在開發者模式顯示實際 ID 與來源。
- GIF 是錄製回放。字幕另置於畫面外，App 內容沒有重畫、替換或以概念圖代替。未使用私人資料、登入畫面、憑證或原始私人對話。

local.11 原生 Codex CLI／Claude Desktop 接續屬於早期內部歷史交付（未納入本公開來源樹），不出現在此 GIF，也不計為本輪新原生會話。當前本地生成式模型推論：**未執行（環境限制）**。

### 來源、重現與授權邊界

- 錄製腳本（`scripts/prepare_recorded_demo.py`、`scripts/capture_demo.cjs`、`scripts/render_demo_gif.py`）與原始擷取幀屬於歷史開發倉庫，未隨本公開來源樹散布；本目錄僅收錄經核對的合成媒體與 [provenance.json](provenance.json) 校驗清單，並由 [verify_public_source.py](../../../scripts/verify_public_source.py) 鎖定 SHA-256。
- 若要在目前公開版實際重跑隔離的合成同庫流程，請依[合成資料示範步驟](../QUICK_DEMO.md)執行。
- 以上截圖與 GIF 為專案自製合成操作錄影，未再散布系統字型檔或第三方圖片；畫面中出現的品牌標誌仍依[品牌說明](../../../BRAND_POLICY.md)另行管理。

## English

Recorded on 2026-10-28 using isolated synthetic "Starport" data and the real Electron / Core / Skill stack.

| Asset | Contents |
| --- | --- |
| [overview.png](overview.png) | Default Standard mode, five primary navigation entries, and synthetic memories |
| [universe.png](universe.png) | Real 3D Memory Universe before saving the new draft (6 memories in the selected project) |
| [walkthrough.gif](walkthrough.gif) | 14.32 s, 12 frames: Standard mode → 3D universe → Skill write & live UI refresh → independent readback → Developer mode |
| [developer.png](developer.png) | Real Snapshot, permissions, and read-only diagnostics on the same store |
| [provenance.json](provenance.json) | Memory ID, source, outcomes, per-frame metadata, and media SHA-256 digests |

### How to read this recording

- The analysis content was written in the **authorized Codex development session**, and the recorder invoked the real Skill / Core to save the draft, submit classification, and approve saving it; the recorder did not call another model.
- Writes occurred only in a fresh isolated synthetic copy: total memories `7 → 8`, Starport project `6 → 7`, saved relations `1 → 2`. Capture waited for the new Memory ID to appear in the GUI without manual reload.
- A **separate Skill subprocess** then read back the source and saved classification by ID. This verifies subprocess continuity, **not a new native Codex or Claude conversation**.
- The new memory is `star-ac232dcc1c81` with source `synthetic:local12-r2/recorded-demo/current-codex`. Standard mode hides internal identifiers; Developer mode displays the actual ID and source for the same memory.
- The GIF is a recorded playback. Captions are placed outside the app viewport, and captured UI frames were not redrawn, swapped, or mocked. No private data, login screens, credentials, or personal chats were used.

Earlier local.11 native Codex CLI / Claude Desktop handoff records belong to internal project history outside this public source tree and do not appear in this GIF. Local generative model inference was **not run (environment limit)**.

### Provenance, hands-on reproduction, and brand scope

- The historical local.12 R2 recording scripts (`scripts/prepare_recorded_demo.py`, `scripts/capture_demo.cjs`, `scripts/render_demo_gif.py`) and raw frames remain outside this public source tree. Only the reviewed synthetic media and [provenance.json](provenance.json) are included here, pinned by SHA-256 in [verify_public_source.py](../../../scripts/verify_public_source.py).
- To run the current public isolated shared-store walkthrough yourself, follow the [synthetic shared-store demo](../QUICK_DEMO.md#english).
- These assets are project-owned synthetic recordings without redistributed third-party images or font files. Brand marks visible in the historical app frames remain governed by the [brand policy](../../../BRAND_POLICY.md).
