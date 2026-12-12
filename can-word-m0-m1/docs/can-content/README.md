# CAN CONTENT

CAN CONTENT 的第一個原型在現有 CAN WORD 倉庫運行。它將 UTF-8 文字匯入獨立工作空間，保存任意字素範圍的修改與固定引用，並從任意保留版本分支。[白皮書](WHITEPAPER.md) · [存儲決策](ADR-001-store.md) · [資料格式](SCHEMA.md) · [驗收與實測](TEST-MATRIX.md)

[當前狀態與交接](STATUS.md) · [M2 操作與遷移](M2.md) · [M2 驗收結果](M2-TESTS.md) · [M1 操作與資料規則](M1.md) · [M1 驗收結果](M1-TESTS.md)

## macOS App

從 `can-word-m0-m1/` 執行。打包會建立本機簽名的 CAN CONTENT App，使用原 CAN WORD 的完整 AppKit 文檔編輯器，並內附 Rust CLI。

```sh
sh tools/build_content_demo.sh "$PWD/target/content-m2/CAN CONTENT.app"
open "target/content-m2/CAN CONTENT.app"
```

首頁的「打開文件」和「新建文檔」會進入原有的分頁編輯器，可使用 DOCX、表格、圖片、繪圖、版面及 PDF 匯出。首頁或「檔案」選單可打開「版本與引用工作空間」（⌘⇧K）。首次開啟會建立本機的「研究筆記」範例。`main` 與 `exhibition` 由同一版初稿分出。以 ⌘S 保存新版本，在右側讀取舊版、命名版本或查看固定引用。從任何顯示中的版本按左欄「＋」建立分支。建立引用前，先儲存文字，再選取一段並按「固定選區」。本機資料在 `~/Library/Application Support/CAN CONTENT/workspace/`，重新開啟後可繼續操作。

```sh
demo_test=$(mktemp -d)
CAN_SUITE_HOME="$demo_test/suite" CAN_CONTENT_DEMO_HOME="$demo_test/workspace" "target/content-m2/CAN CONTENT.app/Contents/MacOS/CanContent" --content-smoke
```

M2 工作空間以 AppKit 的 `NSTextView` 處理編輯與選區，透過 Rust FFI 讀寫版本。分支頭可以直接編輯或開到原有分頁編輯器，兩個入口保存到同一版本歷史。讀取歷史版本後可從該版另開分支。「檔案 → 納入版本工作空間」可匯入 DOCX、UTF-8 Markdown、純文字及既有 CAN WORD 專案資料夾，並保留可還原的原件。

## 完整桌面版回歸

```sh
app_test=$(mktemp -d)
sh tools/build_content_demo.sh --debug "$app_test/CAN CONTENT.app"
cancontent="$app_test/CAN CONTENT.app/Contents/MacOS/CanContent"
export CAN_SUITE_HOME="$app_test/suite"
"$cancontent" --writing-smoke "$app_test/writing"
target/release/canword new docs/spec-v0.3/reference-v0.1/example/document.md --out "$app_test/reference.docx"
CAN_CONTENT_SMOKE_DOCX="$app_test/reference.docx" CAN_CONTENT_SMOKE_OUTPUT="$app_test/docx" "$cancontent" --project-smoke
```

`--writing-smoke` 測試原生文字輸入、Markdown 重開、DOCX 匯出與 PDF 資料；`--project-smoke` 測試含表格與圖片的 DOCX 專案、修改保存、重開和保留格式的 DOCX 匯出。

## 在終端試用

從 `can-word-m0-m1/` 執行。下列命令只在新的臨時目錄建立合成文件。

```sh
cargo build --release --locked -p can-cli
canword="$PWD/target/release/canword"
demo=$(mktemp -d)
printf '原文 A\r\n' > "$demo/source.txt"
printf '%s' '{"start":0,"end":6,"text":"改稿"}' > "$demo/patch.json"

"$canword" content init "$demo/workspace"
"$canword" content import "$demo/workspace" "$demo/source.txt"
"$canword" content checkpoint "$demo/workspace" --name V1
"$canword" content branch "$demo/workspace" --name lecture --from V1
"$canword" content reference "$demo/workspace" --name quote --from V1 --start 0 --end 6
original=$("$canword" content read "$demo/workspace" --revision V1 | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["revision"]["id"])')
"$canword" content edit "$demo/workspace" --branch lecture --expected "$original" --patch "$demo/patch.json"
"$canword" content read "$demo/workspace" --branch lecture
"$canword" content resolve "$demo/workspace" quote
"$canword" content diff "$demo/workspace" --from V1 --to branch:lecture
"$canword" content branches "$demo/workspace"
"$canword" content verify "$demo/workspace"
```

`lecture` 讀到「改稿 A」，固定引用 `quote` 讀到「原文」。`read` 的 `revision.parent` 可用作下一次歷史讀取的 `--revision`。要另行匯入一份文件，為 `import` 指定新的 `--branch` 名稱；相同文字可去重，兩份匯入各有獨立的出現身份。

工作空間路徑以 `init` 建立。所有編輯與引用的 `start`、`end` 為 UTF-8 位元組偏移，採左閉右開，且兩端都須位於擴展字素邊界。修改前以 `read` 取得當前分支的 UUID。如果另一寫入者已提交，命令返回退出碼 3，JSON 附上 `expected` 和 `actual`，可重新讀取後選擇修改。

## 重跑 M0 驗收

```sh
cargo test -p can-content --locked
cargo test -p can-cli --locked --test content
cargo fmt --all -- --check
cargo clippy --workspace --locked --all-targets -- -D warnings
cargo test --workspace --locked
cargo build --release --workspace --locked
cargo build --release --locked -p can-content --example benchmark
python3 tools/content_benchmark.py --out target/content-evidence
python3 tools/resource_report.py --out target/content-resource
```

`tools/content_benchmark.py` 可用 `--workload local-100k` 只跑局部替換。完整數據與測試環境見 [驗收與實測](TEST-MATRIX.md)。
