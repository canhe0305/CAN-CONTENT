#!/bin/zsh
# Finder launcher for the offline CAN CONTENT conversion preview.
set -eu
here=${0:A:h}
engine="$here/canword"
[[ -x "$engine" ]] || engine="$here/../target/release/canword"
if [[ ! -x "$engine" ]]; then
  print -u2 '找不到 canword。請將整個資料夾解壓後再執行。'
  exit 1
fi
if (( $# == 0 )); then
  source_path=$(/usr/bin/osascript -e 'POSIX path of (choose file with prompt "選擇 Markdown、PPTX 或匯入資料夾中的 document.md")') || exit 0
else
  source_path=${1:a}
fi
case "${source_path:e:l}" in
  pptx) base="${source_path:r}-Markdown"; suffix='' ;;
  md|markdown)
    if [[ "${source_path:t:l}" == "document.md" && -f "${source_path:h}/slides.json" ]]; then
      base="${source_path:h}/Revised"
    else
      base="${source_path:r}"
    fi
    suffix=.pptx ;;
  *) print -u2 '請選取 .md、.markdown 或 .pptx 檔案。'; exit 2 ;;
esac
destination="$base$suffix"
integer n=2
while [[ -e "$destination" || -L "$destination" ]]; do
  destination="$base-$n$suffix"
  (( n++ ))
done
"$engine" content slides "$source_path" --out "$destination"
print -r -- "已儲存於 $destination"
if (( $# == 0 )); then
  /usr/bin/open -R "$destination"
fi
