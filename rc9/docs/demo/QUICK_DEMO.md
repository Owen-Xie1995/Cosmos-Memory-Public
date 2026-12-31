# Cosmos Memory 0.4.0-rc.9 · Build 4209｜合成同庫示範 / Synthetic shared-store demo

> RC9 封存說明。僅供新建的合成庫試用，從儲存庫的 `rc9/` 目錄執行。[版本差異](../../README.md)
>
> Archived RC9 instructions. Use a fresh synthetic store only. Run from the repository’s `rc9/` directory. [Scope and limitations](../../README.md#english)

[繁體中文](#繁體中文) · [English](#english) · [共用指令 / Commands](#commands)

## 繁體中文

使用[本機來源建置](../developer/MACOS_ARM64_BUILD.md)產出的 Complete ZIP 與對應的 `SHA256SUMS.txt`。下方[共用指令](#commands)先核對 ZIP，再在新暫存目錄建立隔離安裝、合成 Store 和來源檔。Skill 將一筆有來源的事實存為私密草稿。

1. 執行下方指令。記下印出的 `Demo directory` 和啟動命令。若寫入結果不明，先在同一測試庫查詢該標題，確認後再繼續。
2. 在 Terminal 執行印出的啟動命令。在「我的記憶」選擇 `Cosmos Demo`，確認一筆 `Demo relay is online`，查看「已保存・待核對」及 `SYNTHETIC-SOURCE.md` 的來源。切到「3D 記憶宇宙」，從清單定位該筆記憶。
3. 在接續區填入前文主題 `Demo relay`。試問 `What time did the check finish?` 和 `What was the price?`。第一題會標出檢查在 7:15 pm 完成的原句。第二題只有相關記錄，價格保持未知。兩題都要保留草稿狀態。下方命令也會以 Skill 查詢這筆合成資料。
4. 結束 App，再按照[封存指令](#retire)確認解除安裝會保留外部合成 Store。[安裝與還原](../user/INSTALL_MACOS_ARM64.md)

## English

Use the Complete ZIP and matching `SHA256SUMS.txt` from a [local source build](../developer/MACOS_ARM64_BUILD.md#english). The [shared commands](#commands) verify the ZIP and create an isolated installation, synthetic store, and source file in a fresh temporary directory. The Skill saves one sourced fact as a private draft.

1. Run the commands below. Record the printed `Demo directory` and launch command. If a write outcome is unclear, check the title in the same demo store before proceeding.
2. In Terminal, run the printed launch command. Under **My Memories**, select `Cosmos Demo` and confirm the single `Demo relay is online` draft and its `SYNTHETIC-SOURCE.md` source. Switch to **3D Memory Universe** and locate the same memory from its list.
3. In the handoff panel, enter `Demo relay` as the prior topic. Ask `What time did the check finish?` and `What was the price?` Check the highlighted sentence for the 7:15 pm finish. The price stays unknown. Keep the draft warning visible in both cases. The commands below also query the synthetic record using the Skill.
4. Quit the app, then follow the [retirement commands](#retire) to confirm that uninstall preserves the external synthetic store. [Install and restore guide](../user/INSTALL_MACOS_ARM64.md#english)

## Commands

將 `artifacts` 改成含有 Complete ZIP 與可信校驗清單的目錄。 / Set `artifacts` to the directory containing the Complete ZIP and its trusted checksum list.

```sh
(
  set -eu
  artifacts=/absolute/path/to/p4-artifacts
  package_name=Cosmos-Memory-P4-complete-macos-arm64
  archive="$artifacts/$package_name.zip"
  expected=$(/usr/bin/awk -v name="$package_name.zip" '$2 == name { print $1 }' "$artifacts/SHA256SUMS.txt")
  digest=$(/usr/bin/shasum -a 256 "$archive")
  if [ "${#expected}" -ne 64 ] || [ "${digest%% *}" != "$expected" ]; then
    printf '%s\n' 'The Complete ZIP and checksum list disagree.' >&2
    exit 1
  fi

  demo=$(/usr/bin/mktemp -d /private/tmp/cosmos-p4-demo.XXXXXX)
  printf 'Demo directory: %s\n' "$demo"
  /usr/bin/ditto -x -k "$archive" "$demo/unpacked"
  package="$demo/unpacked/$package_name"
  install="$demo/installation"
  store="$demo/store"
  project='Cosmos Demo'
  title='Demo relay is online'
  content='A fictional relay passed the demonstration health check. The check finished at 7:15 pm.'
  source="$demo/SYNTHETIC-SOURCE.md"
  printf '# Synthetic observation\n\n%s\n' "$content" > "$source"

  "$package/cosmos" verify
  "$package/cosmos" install --destination "$install"
  "$install/cosmos" init --store-dir "$store" --project "$project" --approve
  "$install/cosmos" attach --store-dir "$store"
  "$install/cosmos" verify

  python="$install/payload/Cosmos Memory P4.app/Contents/Resources/python-runtime/bin/python3.12"
  skill="$install/.agents/skills/cosmos-memory/scripts/memory.py"
  status_json=$("$install/cosmos" status --store-dir "$store" --project "$project")
  binding=$(printf '%s\n' "$status_json" | "$python" -I -S -B -c '
import json
import sys
r = json.load(sys.stdin)
assert r["state"] == "READY" and r["database"] == sys.argv[1]
assert r["first_project"] == sys.argv[2] and r["counts"]["memories"] == 0
assert r["skill"]["store_binding"] == {"store_id": r["store_id"], "generation": r["generation"]}
print(r["store_id"], r["generation"])
' "$store/memory.sqlite3" "$project")
  "$python" -I -S -B "$skill" --data-dir "$store" \
    --store-id "${binding% *}" --generation "${binding#* }" \
    remember --project "$project" --kind fact --title "$title" \
    --source "$source" --content "$content"
  "$python" -I -S -B "$skill" --data-dir "$store" list --project "$project" --brief
  for question in 'What time did the check finish?' 'What was the price?'; do
    "$python" -I -S -B "$skill" --data-dir "$store" context --project "$project" \
      --topic-hint 'Demo relay' --query "$question" --format text
  done
  printf 'Launch in Terminal: "%s/cosmos" launch\n' "$install"
)
```

## Retire

將 `demo` 改成上述指令印出的 `Demo directory`。 / Set `demo` to the printed `Demo directory`.

```sh
(
  set -eu
  demo=/private/tmp/cosmos-p4-demo.REPLACE
  database="$demo/store/memory.sqlite3"
  before=$(/usr/bin/shasum -a 256 "$database")
  "$demo/installation/cosmos" uninstall --retire-to "$demo/retired" --approve
  test ! -e "$demo/installation"
  test -f "$demo/retired/install-receipt.json"
  test "$before" = "$(/usr/bin/shasum -a 256 "$database")"
  printf 'Original synthetic store preserved at %s\n' "$database"
)
```
