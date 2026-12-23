use can_content_core::daily::*;
use can_content_core::project::{Doc, SaveResult};

fn home(name: &str) -> std::path::PathBuf {
    let home = std::env::temp_dir().join(format!("can-daily-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    home
}

#[test]
fn everything_goes_on_in_one_document() {
    let home = home("one");
    let d = dir(&home);
    assert_eq!(read(&d).unwrap(), "");
    assert!(merge(&d).unwrap().is_empty() && !d.exists(), "只是看看不會留下東西");
    let p = open(&d).unwrap();
    for bad in ["../../x", "2026-12-2", "2026/12/23", "二〇二六年"] {
        assert!(append(&p, bad, "x").is_err());
    }
    append(&p, "2026-12-23", "一件事\n").unwrap();
    let (before, now) = append(&p, "2026-12-23", "  另一件\n\n").unwrap();
    assert_eq!(now.text.as_deref(), Some("# Daily\n\n## 2026 年 12 月 23 日\n\n一件事\n\n另一件\n"));
    assert_eq!(read(&d).unwrap(), now.text.unwrap());
    assert!(p.poll(Doc::Main).is_none(), "自己寫的不算外部修改");
    assert!(matches!(p.save(Doc::Main, &before, now.sha.as_deref()).unwrap(), SaveResult::Saved { .. }));

    // 打開沒寫，隔天日期不會空著堆起來
    begin(&p, "2026-12-24").unwrap();
    begin(&p, "2026-12-24").unwrap();
    begin(&p, "2026-12-25").unwrap();
    append(&p, "2026-12-26", "再一件").unwrap();
    let all = "# Daily\n\n## 2026 年 12 月 23 日\n\n一件事\n\n## 2026 年 12 月 26 日\n\n再一件\n";
    assert_eq!(read(&d).unwrap(), all);

    let (before, now) = clear(&p).unwrap();
    assert_eq!((before.as_str(), now.text.as_deref()), (all, Some("# Daily\n")));
    let kept = p.history().unwrap();
    assert_eq!(kept[0].label, "清空前");
    p.rollback(&kept[0].id, true).unwrap();
    assert_eq!(read(&d).unwrap(), all, "清空了也找得回來");
    std::fs::remove_dir_all(&home).unwrap();
}

#[test]
fn old_days_are_joined_and_nothing_is_lost() {
    let home = home("old");
    let d = dir(&home);
    for (day, text) in [("2026-12-23", "# 2026 年 12 月 23 日\n\n後來的\n\n![](_assets/a.png)\n"), ("2026-12-01", "# 十二月\n\n早的\n\n![](_assets/a.png)\n"), ("2026-12-05", "# 空的\n\n")] {
        std::fs::create_dir_all(d.join(day).join("_assets")).unwrap();
        std::fs::write(d.join(day).join("main.md"), text).unwrap();
        // 同名但不同的圖
        std::fs::write(d.join(day).join("_assets/a.png"), [b"\x89PNG\r\n\x1a\n", day.as_bytes()].concat()).unwrap();
    }
    assert_eq!(merge(&d).unwrap().len(), 3);
    let text = read(&d).unwrap();
    let at = |s: &str| text.find(s).unwrap_or_else(|| panic!("少了 {s}：{text}"));
    assert!(at("12 月 1 日") < at("早的") && at("早的") < at("12 月 23 日") && at("12 月 23 日") < at("後來的"));
    assert!(!text.contains("12 月 5 日"));
    let pictures: Vec<_> = text.split("![](").skip(1).map(|s| s.split(')').next().unwrap()).collect();
    assert!(picture(&d, pictures[0]).unwrap().ends_with(b"2026-12-01") && picture(&d, pictures[1]).unwrap().ends_with(b"2026-12-23"));
    assert!(picture(&d, "../../x.png").is_err());
    assert!(std::fs::read_to_string(d.join(".days/2026-12-23/main.md")).unwrap().contains("後來的"), "原來的還在");
    assert!(merge(&d).unwrap().is_empty() && read(&d).unwrap() == text, "只併一次");
    std::fs::remove_dir_all(&home).unwrap();
}
