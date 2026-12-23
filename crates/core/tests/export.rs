use can_content_core::{docx, export::write_outside};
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
    let out = docx::build(md, &HashMap::new(), &Default::default()).unwrap();
    if let Ok(p) = std::env::var("DOCX_OUT") {
        std::fs::write(p, &out).unwrap();
    }
    assert!(out.starts_with(b"PK"));
}

#[test]
fn colours_and_sizes_reach_word_without_leaking_markers() {
    let looks: docx::Looks = serde_json::from_str(
        r##"{"kinds":{"h1":{"color":"#112233","size":24},"a":{"color":"\"/><x"}},"inks":[{"color":"#b23a2a","size":20}]}"##,
    )
    .unwrap();
    let md = "# 題\n\n前\u{fdd0}\u{fdd1}\u{fde1}重**點**\u{fde2}後 [連](https://a.b)";
    let bytes = docx::build(md, &HashMap::new(), &looks).unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut read = |n: &str| {
        let mut s = String::new();
        std::io::Read::read_to_string(&mut zip.by_name(n).unwrap(), &mut s).unwrap();
        s
    };
    let doc = read("word/document.xml");
    assert_eq!(doc.matches(r#"<w:color w:val="b23a2a"/><w:sz w:val="40"/>"#).count(), 2);
    assert!(doc.contains(">前<") && doc.contains(">重<") && doc.contains(">點<") && doc.contains(">後 <"));
    assert!(!doc.contains('\u{fdd1}') && !doc.contains("<x"));
    let styles = read("word/styles.xml");
    assert!(styles.contains(r#"<w:color w:val="112233"/><w:sz w:val="48"/>"#));
}
