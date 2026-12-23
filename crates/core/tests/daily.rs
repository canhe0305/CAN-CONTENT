use can_input_core::daily::*;
use can_input_core::project::{Doc, SaveResult};

#[test]
fn a_day_is_an_ordinary_document_that_grows() {
    let home = std::env::temp_dir().join(format!("can-daily-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let d = dir(&home);
    assert_eq!(read(&d, "2026-12-23").unwrap(), "");
    assert!(!d.exists(), "只是看看不會留下東西");
    for bad in ["../../x", "2026-12-2", "2026/12/23", "二〇二六年"] {
        assert!(open(&d, bad).is_err() && read(&d, bad).is_err());
    }
    let p = open(&d, "2026-12-23").unwrap();
    let title = title("2026-12-23").unwrap();
    p.append(&title, "一件事\n").unwrap();
    let (before, now) = p.append(&title, "  另一件\n\n").unwrap();
    assert_eq!(now.text.as_deref(), Some("# 2026 年 12 月 23 日\n\n一件事\n\n另一件\n"));
    assert_eq!(read(&d, "2026-12-23").unwrap(), now.text.unwrap());
    assert!(p.poll(Doc::Main).is_none(), "自己寫的不算外部修改");
    assert!(matches!(p.save(Doc::Main, &before, now.sha.as_deref()).unwrap(), SaveResult::Saved { .. }));
    assert_eq!(read(&d, "2026-12-23").unwrap(), "# 2026 年 12 月 23 日\n\n一件事\n");
    open(&d, "2026-12-24").unwrap();
    open(&d, "2026-12-01").unwrap().append("舊", "早一點的").unwrap();
    let list = days(&d);
    assert_eq!(list.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["2026-12-23", "2026-12-01"], "新的在前，空的不列");
    std::fs::create_dir_all(d.join("2026-12-01/_assets")).unwrap();
    std::fs::write(d.join("2026-12-01/_assets/a.png"), b"x").unwrap();
    assert_eq!(picture(&d, "2026-12-01", "_assets/a.png").unwrap(), b"x");
    assert!(picture(&d, "2026-12-01", "../2026-12-23/main.md").is_err() && picture(&d, "..", "a.png").is_err());
    assert!(d.join("AGENTS.md").exists() && can_input_core::shelf::is_library(&d));
    std::fs::remove_dir_all(&home).unwrap();
}
