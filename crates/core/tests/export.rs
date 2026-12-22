use can_input_core::{docx, export::write_outside};
use std::collections::HashMap;

#[test]
fn never_writes_inside_project() {
    let dir = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(dir.path()).unwrap().join("p");
    std::fs::create_dir_all(root.join("sub")).unwrap();
    for bad in ["p/a.html", "p/sub/a.html", "p/sub/../a.html"] {
        assert!(write_outside(&root, &dir.path().join(bad), b"x").is_err(), "{bad}");
    }
    write_outside(&root, &dir.path().join("a.html"), b"x").unwrap();
    assert_eq!(std::fs::read(dir.path().join("a.html")).unwrap(), b"x");
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
}

#[test]
fn docx_survives_everything() {
    let md = "---\nx: 1\n---\n# A\n\np **b *i* `c`** ~~s~~ [in](#b) [bad](#nope) [w](https://e.com)\n\n1. a\n   - n\n\n     more\n2. b\n\n3) z\n\n- [x] t\n- u\n\n> q\n>\n> - l\n\n|a|b|\n|-|-:|\n|1|2|\n\n```rs\nx\n\n  y\n```\n\n![](a.png) <b>h</b>\n\n<div>\nraw\n</div>\n\n---\n\n## B\n\nlast[^1]\n\n[^1]: note\n";
    let out = docx::build(md, &HashMap::new()).unwrap();
    if let Ok(p) = std::env::var("DOCX_OUT") {
        std::fs::write(p, &out).unwrap();
    }
    assert!(out.starts_with(b"PK"));
}
