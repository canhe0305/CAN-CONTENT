use can_content_core::history::{self, FILE};
use can_content_core::merge::{Draft, Target};
use can_content_core::project::{Doc, Project, SaveResult};
use can_content_core::{daily, shelf, versions};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

fn folder() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = fs::canonicalize(dir.path()).unwrap();
    (dir, path)
}
fn read(p: impl AsRef<Path>) -> String {
    fs::read_to_string(p).unwrap()
}
/// 假裝這個檔案是很久以前寫的
fn older(p: impl AsRef<Path>, minutes: u64) {
    let at = SystemTime::now() - Duration::from_secs(minutes * 60);
    fs::File::options().write(true).open(p).unwrap().set_modified(at).unwrap();
}
fn put(p: &Project, doc: Doc, text: &str) {
    let now = p.load().unwrap();
    let sha = if doc == Doc::Main { now.main.sha } else { now.slides.sha };
    assert!(matches!(p.save(doc, text, sha.as_deref()).unwrap(), SaveResult::Saved { .. }));
}
fn kinds(p: &Project) -> Vec<(String, String)> {
    p.history().unwrap().into_iter().map(|h| (h.label, h.trigger)).collect()
}
fn then(p: &Project, at: usize) -> String {
    p.history_compare(&p.history().unwrap()[at].id).unwrap().main_then
}
const LONG: &str = "這一段很長，刪掉就很可惜。這一段很長，刪掉就很可惜。這一段很長，刪掉就很可惜。這一段很長，刪掉就很可惜。這一段很長，刪掉就很可惜。這一段很長，刪掉就很可惜。這一段很長，刪掉就很可惜。";

#[test]
fn a_big_deletion_is_always_findable_even_seconds_after_writing_it() {
    let (_t, d) = folder();
    let p = Project::open(&d).unwrap();
    put(&p, Doc::Main, "# 新\n");
    put(&p, Doc::Main, &format!("# 新\n\n{LONG}\n\n第二段\n"));
    assert!(p.history().unwrap().is_empty(), "剛開始寫的不必每個字都留");
    put(&p, Doc::Main, "# 新\n\n第二段\n");
    assert_eq!(kinds(&p), [("".into(), "before_delete".into())]);
    assert!(then(&p, 0).contains(LONG));
    // 接著一直刪，前一筆已經全都有
    put(&p, Doc::Main, "# 新\n");
    assert_eq!(p.history().unwrap().len(), 1);
    // 包上粗體不算刪
    put(&p, Doc::Main, &format!("# 新\n\n{LONG}\n"));
    put(&p, Doc::Main, &format!("# 新\n\n**{LONG}**\n"));
    assert_eq!(p.history().unwrap().len(), 1);
    // 整段換成別的，也是刪
    put(&p, Doc::Main, &format!("# 新\n\n{}\n", "別的字".repeat(90)));
    assert!(then(&p, 0).contains(&format!("**{LONG}**")));
}

#[test]
fn losing_a_slide_is_kept_but_moving_one_is_not() {
    let (_t, d) = folder();
    let p = Project::open(&d).unwrap();
    let deck = |ids: &[&str]| format!(r#"{{"schema_version":1,"slides":[{}]}}"#, ids.iter().map(|i| format!(r#"{{"id":"{i}","title":"頁 {i}"}}"#)).collect::<Vec<_>>().join(","));
    put(&p, Doc::Slides, &deck(&["a", "b", "c"]));
    put(&p, Doc::Slides, &deck(&["c", "a", "b"]));
    assert!(p.history().unwrap().is_empty());
    put(&p, Doc::Slides, &deck(&["c", "b"]));
    assert_eq!(kinds(&p), [("".into(), "before_delete".into())]);
    let id = p.history().unwrap()[0].id.clone();
    p.rollback(&id, false).unwrap();
    assert!(p.load().unwrap().slides.text.unwrap().contains("頁 a"));
}

#[test]
fn coming_back_later_makes_a_version_you_can_see() {
    let (_t, d) = folder();
    fs::write(d.join("main.md"), "# 報告\n\n原來的內容\n").unwrap();
    older(d.join("main.md"), 180);
    let p = Project::open(&d).unwrap();
    assert!(!d.join("版本 1.md").exists(), "只是打開看看，什麼都不多");
    put(&p, Doc::Main, &format!("# 報告\n\n原來的內容\n\n{LONG}\n"));
    assert!(p.grew() && !p.grew());
    assert_eq!(read(d.join("版本 1.md")), "# 報告\n\n原來的內容\n");
    // 同一輪接著寫，不再多一版
    put(&p, Doc::Main, &format!("# 報告\n\n原來的內容\n\n{LONG}再一點\n"));
    assert_eq!(versions::list(&d).len(), 1);

    // 離開時留底；隔天回來改，那一筆成為第二版，不重複存
    p.rest().unwrap();
    p.rest().unwrap();
    assert_eq!(kinds(&p), [("".into(), "auto".into()), ("版本 1".into(), "version".into())]);
    older(d.join("main.md"), 600);
    let p = Project::open(&d).unwrap();
    put(&p, Doc::Main, "# 報告\n");
    assert_eq!(kinds(&p), [("版本 2".into(), "auto".into()), ("版本 1".into(), "version".into())]);
    // 只差幾個字的不另外算一版，但還是留底
    let small = Project::open(&d).unwrap();
    small.keep_version().unwrap();
    put(&small, Doc::Main, "# 報告啊\n");
    older(d.join("main.md"), 600);
    let small = Project::open(&d).unwrap();
    put(&small, Doc::Main, "# 報告啊啊\n");
    assert_eq!(versions::list(&d).len(), 3);
    assert_eq!(kinds(&small)[0], ("".into(), "auto".into()));

    // 看得見的一版找得到當時的紀錄；自己改過的只剩字；刪掉的號碼不再用
    let v2 = d.join("版本 2.md");
    let (id, text) = small.version_at(&v2).unwrap();
    assert!(id.is_some() && text.contains(LONG));
    fs::write(&v2, "我改過\n").unwrap();
    assert_eq!(small.version_at(&v2).unwrap(), (None, "我改過\n".into()));
    assert!(small.version_at(&d.join("main.md")).is_err());
    fs::remove_file(d.join("版本 3.md")).unwrap();
    put(&small, Doc::Main, "# 報告\n\n另一個方向\n");
    assert!(small.keep_version().unwrap() && !small.keep_version().unwrap());
    assert!(d.join("版本 4.md").exists());
}

#[test]
fn versions_sit_under_their_document_and_follow_it() {
    let (_t, d) = folder();
    let note = d.join("講稿.md");
    fs::write(&note, "# 講稿\n\n![](_assets/a.png)\n").unwrap();
    let p = Project::open(&note).unwrap();
    assert!(p.keep_version().unwrap());
    assert_eq!(read(d.join("講稿 版本/版本 1.md")), "# 講稿\n\n![](../_assets/a.png)\n");
    let (id, text) = p.version_at(&d.join("講稿 版本/版本 1.md")).unwrap();
    assert!(id.is_some() && text == read(&note));
    let names = |dir: &Path| shelf::list_dir(dir).unwrap().into_iter().map(|n| (n.name, n.children.into_iter().map(|c| c.name).collect::<Vec<_>>())).collect::<Vec<_>>();
    assert_eq!(names(&d), [("講稿.md".to_string(), vec!["版本 1".to_string()])]);
    let moved = shelf::rename_entry(&note, "定稿", Some(&d)).unwrap();
    assert!(d.join("定稿 版本/版本 1.md").is_file() && !d.join("講稿 版本").exists());
    let copy = shelf::duplicate(&moved, None).unwrap();
    assert_eq!((copy.file_name().unwrap().to_str().unwrap(), read(&copy)), ("定稿 2.md", read(&moved)));

    // Obsidian 庫裡不多出看得見的檔案，左邊照樣列得出來
    let vault = d.join("庫");
    fs::create_dir_all(vault.join(".obsidian")).unwrap();
    fs::write(vault.join("n.md"), "筆記\n").unwrap();
    assert!(Project::open_in(&vault.join("n.md"), Some(&vault)).unwrap().keep_version().unwrap());
    let seen: Vec<_> = fs::read_dir(&vault).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).filter(|n| !n.starts_with('.')).collect();
    assert_eq!(seen, ["n.md"]);
    assert_eq!(names(&vault), [("n.md".to_string(), vec!["版本 1".to_string()])]);

    // 自己有資料夾的，版本就在裡面；整個還是一份文件
    let doc = d.join("述職");
    fs::create_dir_all(&doc).unwrap();
    fs::write(doc.join("main.md"), "正文\n").unwrap();
    versions::keep_original(&doc, "述職.docx", b"word").unwrap();
    versions::keep_original(&doc, "述職.docx", b"word").unwrap();
    versions::keep_original(&doc, "述職.docx", b"other").unwrap();
    Project::open(&doc).unwrap().keep_version().unwrap();
    let node = shelf::list_dir(&d).unwrap().into_iter().find(|n| n.name == "述職").unwrap();
    assert_eq!(node.kind, shelf::TreeKind::Bundle);
    assert_eq!(node.children.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["版本 1", "述職 2（原版）.docx", "述職（原版）.docx"]);
    assert!(can_content_core::merge::scan(&doc).unwrap().is_empty(), "原版不會再被當成要匯入的");
    let copy = shelf::duplicate(&doc, None).unwrap();
    assert_eq!(fs::read_dir(&copy).unwrap().count(), 1);
}

#[test]
fn an_import_into_a_new_document_is_version_one() {
    let (_t, d) = folder();
    let (from, doc) = (d.join("a.md"), d.join("新"));
    fs::write(&from, "# 甲\n\n內容\n").unwrap();
    fs::create_dir_all(&doc).unwrap();
    let p = Project::open(&doc).unwrap();
    let mut draft = Draft::new(&doc);
    draft.office(&from);
    let main = draft.sources[0].text();
    p.apply_import(&draft, &[Target::Main], "", &main).unwrap();
    assert_eq!(read(doc.join("版本 1.md")), main);
    assert_eq!(kinds(&p)[0].0, "版本 1");
}

#[test]
fn old_ones_thin_out_but_nothing_the_author_made_is_touched() {
    let (_t, d) = folder();
    let p = Project::open(&d).unwrap();
    // 三個月，每天十筆，十分鐘一筆；另外每十天有一筆是作者自己的
    let now = chrono::Utc::now();
    let mut last = vec![];
    for day in (0..90i64).rev() {
        for n in 0..10i64 {
            fs::write(d.join("main.md"), format!("{}第 {day} 天 {n}\n", "一樣的\n".repeat(30))).unwrap();
            let (label, trigger) = if day % 10 == 0 && n == 3 { ("版本", "manual") } else if n == 5 { ("", "before_import") } else { ("", "auto") };
            let state = history::current_at(&d.join("main.md"), &d.join("slides.json")).unwrap();
            let record = history::append_as(&d, &last, &state, label, trigger, now - chrono::Duration::days(day) - chrono::Duration::hours(2) + chrono::Duration::minutes(n * 10)).unwrap();
            last = vec![history::Replayed { record, state: Some(state) }];
        }
    }
    let before = p.history().unwrap();
    assert_eq!(before.len(), 900);
    older(d.join(FILE), 30);
    let stamp = fs::metadata(d.join(FILE)).unwrap().modified().unwrap();
    assert!(p.thin().unwrap() > 500);
    let after = p.history().unwrap();
    assert!(after.iter().all(|h| h.restorable), "留下來的每一筆都還原得了");
    let own = |all: &[can_content_core::project::HistoryItem]| all.iter().filter(|h| !h.label.is_empty() || h.trigger == "before_import").map(|h| h.id.clone()).collect::<Vec<_>>();
    assert_eq!(own(&before), own(&after));
    assert_eq!(after[..10].iter().map(|h| &h.id).collect::<Vec<_>>(), before[..10].iter().map(|h| &h.id).collect::<Vec<_>>(), "今天的都在");
    assert!(after.len() < 330, "{}", after.len());
    assert_eq!(fs::metadata(d.join(FILE)).unwrap().modified().unwrap(), stamp);
    assert_eq!(p.thin().unwrap(), 0);
    // 有損壞的就一筆都不動
    let raw = read(d.join(FILE)).replacen("第 89 天", "第 88 天", 1);
    fs::write(d.join(FILE), &raw).unwrap();
    assert_eq!(p.thin_as_of(now + chrono::Duration::days(60)).unwrap(), 0);
    assert_eq!(read(d.join(FILE)), raw);
}

#[test]
fn daily_keeps_quietly_and_moves_without_taking_anything_else() {
    let (_t, d) = folder();
    let (home, vault) = (d.join("CAN"), d.join("庫"));
    let from = daily::dir(&home);
    let p = daily::open(&from).unwrap();
    daily::append(&p, "2026-12-23", &format!("{LONG}\n\n![](_assets/mine.png)")).unwrap();
    fs::create_dir_all(from.join("_assets")).unwrap();
    fs::write(from.join("_assets/mine.png"), b"mine").unwrap();
    fs::create_dir_all(from.join(".days/2026-12-01")).unwrap();
    fs::write(from.join(".days/2026-12-01/main.md"), "舊\n").unwrap();
    older(from.join("main.md"), 600);
    let p = daily::open(&from).unwrap();
    daily::append(&p, "2026-12-24", "今天").unwrap();
    assert!(!from.join("版本 1.md").exists() && p.history().unwrap().len() == 1, "只在背後留底");
    let text = read(from.join("main.md"));

    // 庫裡已經有使用者自己的日記
    let to = daily::dir(&vault);
    fs::create_dir_all(to.join("2026-12-21")).unwrap();
    fs::create_dir_all(to.join("_assets")).unwrap();
    fs::write(to.join("2026-12-21.md"), "自己的\n").unwrap();
    fs::write(to.join("2026-12-21/main.md"), "也是自己的\n").unwrap();
    fs::write(to.join("_assets/theirs.png"), b"theirs").unwrap();
    assert!(daily::relocate(&from, &to).unwrap());
    assert!(!from.exists());
    assert_eq!(read(to.join("main.md")), text);
    assert_eq!(daily::open(&to).unwrap().history().unwrap().len(), 1);
    assert_eq!(read(to.join(".days/2026-12-01/main.md")), "舊\n");
    // 搬回來：自己的日記和圖片留在原處
    assert!(daily::relocate(&to, &from).unwrap());
    assert_eq!(read(from.join("main.md")), text);
    assert!(from.join("_assets/mine.png").is_file() && !from.join("_assets/theirs.png").exists());
    assert!(!to.join("main.md").exists() && !to.join(".days").exists());
    assert_eq!((read(to.join("2026-12-21.md")), read(to.join("2026-12-21/main.md"))), ("自己的\n".into(), "也是自己的\n".into()));
    assert!(to.join("_assets/theirs.png").is_file());
    // 那裡已經有一份就不搬
    fs::write(to.join("main.md"), "另一份\n").unwrap();
    assert!(!daily::relocate(&from, &to).unwrap());
    assert_eq!((read(from.join("main.md")), read(to.join("main.md"))), (text, "另一份\n".into()));
}
