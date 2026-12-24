use can_content_core::daily::{append, begin, clear, open};
use can_content_core::language::use_english;
use can_content_core::project::Content;
use can_content_core::shelf::create;
use std::fs::{read_to_string, write};

/// 說哪種話是整個程式共用的，所以全部放在同一個測試裡
#[test]
fn english_writes_english_and_still_knows_the_chinese_dates() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path().join("Daily");
    let p = open(&d).unwrap();
    let text = |c: (String, Content)| c.1.text.unwrap();
    append(&p, "2026-12-23", "一件事").unwrap();

    use_english(true);
    // 同一天，中文寫的日期就算數，也不改寫它
    let old = "# Daily\n\n## 2026 年 12 月 23 日\n\n一件事\n\nmore\n";
    assert_eq!(text(append(&p, "2026-12-23", "more").unwrap()), old);
    begin(&p, "2026-12-23").unwrap();
    assert_eq!(read_to_string(d.join("main.md")).unwrap(), old);
    // 空著的英文日期一樣會被下一天取代
    begin(&p, "2026-12-24").unwrap();
    assert!(read_to_string(d.join("main.md")).unwrap().ends_with("more\n\n## December 24, 2026\n\n"));
    let next = format!("{old}\n## December 25, 2026\n\nnew\n");
    assert_eq!(text(append(&p, "2026-12-25", "new").unwrap()), next);
    assert!(append(&p, "bad", "x").unwrap_err().contains("date"));

    use_english(false);
    assert_eq!(text(append(&p, "2026-12-25", "又").unwrap()), format!("{next}\n又\n"));

    use_english(true);
    clear(&p).unwrap();
    assert_eq!(p.history().unwrap()[0].label, "Before clearing");
    assert!(create(dir.path(), " ").unwrap().ends_with("Untitled"));
    write(d.join("slides.json"), "{").unwrap();
    assert!(p.load().unwrap().slides_error.is_some());
}

/// 每一句都有兩種：核心與桌面命令裡，中文不會單獨出現在 say( 以外
#[test]
fn no_chinese_outside_say() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    // 寫進檔案或辨認檔案用的，不是介面
    const KEPT: [&str; 5] = ["\"年\"", "年 {m} 月", "ends_with([", ".expect(", ": [&str; 2] = ["];
    let han = |s: &str| s.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c));
    let mut bad = vec![];
    for dir in [root.join("src"), root.join("../../src-tauri/src")] {
        for f in std::fs::read_dir(dir).unwrap().flatten().filter(|f| f.path().extension().is_some_and(|e| e == "rs")) {
            for (n, line) in read_to_string(f.path()).unwrap().lines().take_while(|l| *l != "#[cfg(test)]").enumerate() {
                let code = line.split("//").next().unwrap();
                if han(code) && !code.contains("say(") && !KEPT.iter().any(|k| code.contains(k)) {
                    bad.push(format!("{}:{} {}", f.path().display(), n + 1, code.trim()));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}
