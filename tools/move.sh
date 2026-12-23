#!/bin/bash
# 把整個專案抄到別的地方，在新位置裝好並檢查。原來的一個字都不動。
#   pnpm move "/Volumes/新的磁碟/資料夾"
# CLAUDE_PROJECTS 可以換掉 Claude 記憶的位置（測試用）
set -euo pipefail

stop() { printf '✗ %s\n' "$1" >&2; exit 1; }
say() { printf '\n── %s\n' "$1"; }

[ $# -eq 1 ] && [ -n "$1" ] || stop '用法：pnpm move "/要放到的/資料夾"'
from=$(cd "$(dirname "$0")/.." && pwd -P)
name=$(basename "$from")
# 相對路徑以打指令的地方為準；pnpm 會先換到專案裡
case "$1" in /*) want=$1 ;; *) want="${INIT_CWD:-$PWD}/$1" ;; esac
[ -d "$want" ] || stop "沒有這個資料夾：$want"
into=$(cd "$want" && pwd -P)
to="${into%/}/$name"

# ── 能不能搬
[ -d "$from/.git" ] || stop '這裡是分出去的工作樹，請在主要的資料夾裡執行'
case "$into/" in "$from"/*) stop '不能搬到自己裡面' ;; esac
[ ! -e "$to" ] && [ ! -L "$to" ] || stop "已經有了，不會覆寫：$to"
changes=$(git -C "$from" -c core.quotepath=off status --porcelain)
[ -z "$changes" ] || stop "還有沒提交的改動，先提交：
$changes"
[ "$(git -C "$from" worktree list --porcelain | grep -c '^worktree ')" -eq 1 ] ||
  stop "還有分出去的工作樹，裡面的改動不會被帶走。先合併或收掉：
$(git -C "$from" worktree list | tail -n +2)"

probe=$(mktemp -d "${into%/}/.can-move.XXXXXX") || stop "這裡不能寫入：$into"
fit=yes
: >"$probe/a"
chmod 644 "$probe/a"
[ ! -x "$probe/a" ] || fit=
chmod 755 "$probe/a"
[ -x "$probe/a" ] || fit=
{ ln -s a "$probe/b" 2>/dev/null && [ -L "$probe/b" ]; } || fit=
rm -rf "$probe"
[ -n "$fit" ] || stop '這個磁碟存不了執行權限或連結（多半是 exFAT 或 FAT），套件和打包會壞。請用 APFS 格式的磁碟'

free=$(df -Pk "$into" | awk 'NR==2 {print $4}')
[ "$free" -ge $((8 * 1024 * 1024)) ] || stop "空間不夠：安裝、檢查與打包約要 8 GB，這裡剩 $((free / 1024 / 1024)) GB"

# ── 抄
say "抄到 $to"
rsync -a --exclude=/node_modules --exclude=/target --exclude=/dist --exclude=/src-tauri/gen \
  --exclude=/.claude/worktrees --exclude=.DS_Store "$from/" "$to/"
[ "$(git -C "$to" rev-parse HEAD)" = "$(git -C "$from" rev-parse HEAD)" ] || stop '新的那份版本不對'
[ "$(git -C "$to" for-each-ref)" = "$(git -C "$from" for-each-ref)" ] || stop '分支沒有抄齊'
[ -z "$(git -C "$to" status --porcelain)" ] || stop '抄過去的檔案和原來的不一樣'
git -C "$to" fsck --full --no-dangling --no-progress || stop 'git 歷史不完整'
echo "$(git -C "$to" rev-list --all --count) 個提交都在"

# Claude 的記憶跟著路徑走：每個不是英文數字的字換成 -
projects=${CLAUDE_PROJECTS:-$HOME/.claude/projects}
key() { node -e 'process.stdout.write(process.argv[1].replace(/[^a-zA-Z0-9]/g, "-"))' "$1"; }
old="$projects/$(key "$from")/memory"
new="$projects/$(key "$to")/memory"
if [ -d "$old" ]; then
  mkdir -p "$new"
  rsync -a --ignore-existing "$old/" "$new/"
  echo "Claude 的記憶也抄過去了"
fi

# ── 在新位置裝好、檢查
cd "$to"
unset CARGO_TARGET_DIR INIT_CWD
say '安裝'
CI=true pnpm install --frozen-lockfile --prefer-offline
say '檢查'
{ pnpm exec tsc --noEmit && pnpm exec vitest run --dir tests; } &
front=$!
good=yes
cargo test --workspace -q || good=
wait "$front" || good=
[ -n "$good" ] || stop "新位置的檢查沒過，先不要用它；原來的沒動。新的那份在：$to"
app=$(node -p 'JSON.parse(require("fs").readFileSync("src-tauri/tauri.conf.json", "utf8")).productName')

say '好了，原來的還在原處，一個字都沒動'
cat <<END
接下來：
  1. cd "$to"
  2. pnpm tauri build
  3. 從選單完全結束舊的 App，再打開
     open "$to/target/release/bundle/macos/$app.app"
     Dock 上的圖示也換成這一個
都沒問題之後，舊的可以自己刪，會空出 $(du -sh "$from" | cut -f1 | tr -d ' ')：
  $from
END
