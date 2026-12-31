# 星港夜航 · Starport Night Sail

[繁中實錄](night-sail-zh.gif) · [English recording](night-sail-en.gif) · [Media checksums](provenance.json)

兩段錄影使用 RC9 Desktop、各自的隔離設定和不同的合成記憶。先選定專案，唯讀載入三筆現行記錄。票價只在草稿中出現。第二次追問集合時間，再從 2D 比較已取代的舊決定。錄影前後比對了測試庫雜湊。較早版本另有 [3D 探索錄影](../local12-r2/README.md)。

The two recordings use RC9 Desktop in separate profiles with different synthetic examples. Load three current records, check the draft fare, ask about the meeting time, then compare two revisions in 2D. The synthetic store hashes were checked before and after capture. An [earlier recording](../local12-r2/README.md) shows the 3D view.

| 情境 / Scenario | 繁中 | English |
| --- | --- | --- |
| Photos · 已確認記錄中的紀念照 | 150 元 | $15 |
| Fare · 草稿中的船票報價 | 320 元，待核對 | $32, pending review |
| Meeting · 現行安排 | 晚上七點，南碼頭 | 7 pm, South Pier |

<a id="try"></a>
## 自己試一筆 · Try one record

這段簡短範例只用 Skill 與 Core。它會建立新的暫存目錄，寫入一筆合成草稿，再用前文追問。它與影片的完整圖形介面情境分開。先從儲存庫根目錄執行 `cd rc9`，再執行下方指令，使用有 FTS5 的 Python 3.12。先確認輸出的新路徑，再查看結果。

This shorter example uses the Skill and Core. It creates a fresh temporary workspace, writes one synthetic draft and asks a follow-up. First run `cd rc9` at the repository root. Run the example from there with Python 3.12 and SQLite FTS5. The full Desktop scenes above use a separate fixture.

```sh
(
  set -eu
  PYTHON="$(command -v python3.12)"
  DEMO="$(mktemp -d /private/tmp/cosmos-example.XXXXXXXX)"
  printf 'Demo directory: %s\n' "$DEMO"
  SKILL="$DEMO/workspace/.agents/skills/cosmos-memory"
  STORE="$DEMO/store"
  "$PYTHON" -I -S -B scripts/install_runtime_skill.py --destination "$SKILL"
  memory() {
    "$PYTHON" -I -S -B "$SKILL/scripts/memory.py" --data-dir "$STORE" "$@"
  }
  memory location
  memory init
  memory remember --project "Night sail" --kind fact \
    --title "Harbor meeting" --source "synthetic:harbor-plan" \
    --content "We meet at South Pier at 7 pm. Photos cost 15 dollars."
  memory list --project "Night sail" --brief
  memory context --project "Night sail" --topic-hint "Harbor meeting" \
    --query "What time do we meet?"
  memory context --project "Night sail" --topic-hint "Harbor meeting" \
    --query "How much is the ticket?"
  "$PYTHON" -I -S -B cosmos-memory/scripts/cosmos.py \
    --db "$STORE/memory.sqlite3" export3d --output "$DEMO/public-only.html"
)
```

第一題應標示集合原句，狀態仍是草稿。第二題只有相關記錄，沒有船票價格。最後的 HTML 預設只匯出公開記錄，這裡應為零顆星。**匯出依整個資料庫的隱私等級篩選，不限目前專案，也不會只選已確認記錄。** HTML 可能含原文。示範只用新建合成庫，請勿換成日常庫。完成後關閉檔案，在 Finder 將本次印出的 `cosmos-example.…` 目錄移至垃圾桶即可。

The first query should highlight the meeting sentence while preserving draft status. The second should return a related record without a fare clue. Expect zero stars in the HTML export because it includes only public records by default. **Export filters the entire database by privacy level, across projects and review states.** HTML can contain original content. Keep the example on its new synthetic store. When finished, close the files and move only the printed `cosmos-example.…` directory to the Trash in Finder.

[保留合成試用環境 / Keep a synthetic workspace](../../../rc9/docs/user/INSTALL_SKILL_FROM_SOURCE.md) · [Local package walkthrough](../../../rc9/docs/demo/QUICK_DEMO.md)
