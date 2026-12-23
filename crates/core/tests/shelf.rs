use can_content_core::shelf::*;
use std::fs;

/// 不屬於任何資料夾的文件，照最近用過的順序列在預設的資料夾
fn seen(file: &std::path::Path) -> Vec<Paper> {
    Libraries::load(&file.with_file_name("folders.json"), std::path::Path::new("/nowhere"), file).papers(file)
}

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
    let got = seen(&file);
    assert_eq!(got.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["a b c", "a b c 2"]);
    assert!(got[0].text.starts_with("# 甲\n\n字") && got[0].text.ends_with('字'));
    assert_eq!(got[1].cover, "封面");
    assert!(got.iter().all(|p| p.modified > 0));
    forget(&file, &a).unwrap();
    assert_eq!(seen(&file).len(), 1);
    assert!(a.join("main.md").exists());
    fs::rename(&b, lib.join("moved")).unwrap();
    assert!(seen(&file).is_empty());
    assert_eq!(list(&file).len(), 1);
    fs::write(&file, "broken").unwrap();
    assert!(seen(&file).is_empty());
}

#[test]
fn documents_live_in_folders_anywhere() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let (recent, file, home, work) = (d.join("recent.json"), d.join("folders.json"), d.join("home"), d.join("外接/課程"));
    let doc = |lib: &std::path::Path, name: &str| {
        let p = create(lib, name).unwrap();
        fs::write(p.join("main.md"), name).unwrap();
        p
    };
    let names = |l: &Libraries| l.papers(&recent).into_iter().map(|p| p.name).collect::<Vec<_>>();
    let (a, _gone, loose) = (doc(&home, "甲"), doc(&home, "拿掉過"), doc(&d.join("別處"), "散"));
    remember(&recent, &a).unwrap();
    remember(&recent, &loose).unwrap();
    // 以前拿掉過的不會又冒出來；單獨打開的列在預設資料夾
    let mut l = Libraries::load(&file, &home, &recent);
    assert_eq!(names(&l), ["散", "甲"]);

    fs::create_dir_all(&work).unwrap();
    assert!(is_library(&work) && is_library(&home) && !is_library(&a));
    fs::write(work.join("講義.docx"), "").unwrap();
    assert!(!is_library(&work), "放著待整理的檔案，是一份文件的材料");
    fs::create_dir(work.join(".隱藏")).unwrap();
    let seen = browse(&d.join("外接")).unwrap();
    assert_eq!(seen.folders.iter().map(|e| (e.name.as_str(), e.document)).collect::<Vec<_>>(), [("課程", false)]);
    assert!(seen.trail.len() > 1 && seen.trail.last().unwrap().name == "外接");
    let seen = browse(&work).unwrap();
    assert_eq!((seen.folders.len(), seen.files.len()), (0, 1));
    assert!(browse(&home).unwrap().folders.iter().all(|e| e.document));
    assert!(browse(&d.join("沒有")).is_err());
    l.enter(&work);
    doc(&work, "Unity");
    assert!(is_library(&work));
    l.save(&file).unwrap();
    // 重新打開還在同一個資料夾；別人直接放進來的文件也看得到
    let mut l = Libraries::load(&file, &home, &recent);
    assert_eq!((names(&l), l.current == work), (vec!["Unity".to_string()], true));
    l.leave(&work);
    l.leave(&home);
    assert_eq!((l.all.len(), l.current == home), (1, true));
    assert!(work.join("Unity/main.md").exists());

    guide(&work);
    assert!(fs::read_to_string(work.join("AGENTS.md")).unwrap().contains("slides.json"));
    assert_eq!(fs::read_to_string(work.join("GEMINI.md")).unwrap(), "@./AGENTS.md\n");
    fs::write(work.join("AGENTS.md"), "我的").unwrap();
    guide(&work);
    assert_eq!(fs::read_to_string(work.join("AGENTS.md")).unwrap(), "我的");
}
