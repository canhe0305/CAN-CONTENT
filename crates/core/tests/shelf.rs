use can_input_core::shelf::*;
use std::fs;

#[test]
fn shelf_lists_recent_first_and_never_touches_documents() {
    let dir = tempfile::tempdir().unwrap();
    let (file, lib) = (dir.path().join("a/recent.json"), dir.path().join("lib"));
    let a = create(&lib, "a/b: c").unwrap();
    let b = create(&lib, "a/b: c").unwrap();
    assert!(a.ends_with("a b c") && b.ends_with("a b c 2"));
    assert!(create(&lib, " .. ").unwrap().ends_with("未命名"));
    fs::write(a.join("main.md"), "# 甲\r\n\r\n".to_string() + &"字".repeat(5000)).unwrap();
    fs::write(b.join("slides.json"), r#"{"slides":[{"title":"封面"}]}"#).unwrap();
    for p in [&a, &b, &a] {
        remember(&file, p).unwrap();
    }
    let got = papers(&file);
    assert_eq!(got.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["a b c", "a b c 2"]);
    assert!(got[0].text.starts_with("# 甲\n\n字") && got[0].text.ends_with('字'));
    assert_eq!(got[1].cover, "封面");
    assert!(got.iter().all(|p| p.modified > 0));
    forget(&file, &a).unwrap();
    assert_eq!(papers(&file).len(), 1);
    assert!(a.join("main.md").exists());
    fs::rename(&b, lib.join("moved")).unwrap();
    assert!(papers(&file).is_empty());
    assert_eq!(list(&file).len(), 1);
    fs::write(&file, "broken").unwrap();
    assert!(papers(&file).is_empty());
}
