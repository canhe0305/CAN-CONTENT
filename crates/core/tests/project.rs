use can_content_core::fsio::sha256;
use can_content_core::history::{apply_patch, make_patch, FILE};
use can_content_core::project::{Content, Doc, External, Project, SaveResult};
use can_content_core::watch::watch;
use std::fs;
use std::path::Path;
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn read(d: &Path, f: &str) -> String {
    fs::read_to_string(d.join(f)).unwrap()
}
fn files(d: &Path) -> Vec<String> {
    let mut v: Vec<_> =
        fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    v.sort();
    v
}

#[test]
fn patch_roundtrip() {
    let cases = ["", "a", "a\n", "a\nb", "a\nb\n", "x\r\ny\r\n", "a\rb\n", "\n\n", "-x\n+y\n@@\n\\z\n", "a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk", "中\n文"];
    for a in cases {
        for b in cases {
            assert_eq!(apply_patch(a, &make_patch(a, b)).as_deref(), Some(b), "{a:?} -> {b:?}");
        }
    }
}

#[test]
fn twenty_snapshots_restore_exactly() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let p = Project::open(d).unwrap();
    let mut want = vec![];
    for i in 0..20 {
        let body: String = (0..200).map(|n| format!("line {n} rev {}\n", if n % 20 == i { i } else { 0 })).collect();
        fs::write(d.join("main.md"), &body).unwrap();
        if i >= 5 {
            fs::write(d.join("slides.json"), format!("{{\"z\":{i},\"a\":[1]}}")).unwrap();
        }
        assert!(p.snapshot(&format!("v{i}"), "manual").unwrap());
        want.push(body);
    }
    assert!(!p.snapshot("", "manual").unwrap(), "無變更不重複記錄");
    let items = p.history().unwrap();
    assert!(items.iter().all(|i| i.restorable));
    for (i, item) in items.iter().rev().enumerate() {
        p.rollback(&item.id, false).unwrap();
        assert_eq!(read(d, "main.md"), want[i]);
        assert_eq!(d.join("slides.json").exists(), i >= 5);
        if i >= 5 {
            assert_eq!(read(d, "slides.json"), format!("{{\n  \"a\": [\n    1\n  ],\n  \"z\": {i}\n}}\n"));
        }
    }
    assert!(p.history().unwrap().iter().all(|i| i.restorable));
    assert_eq!(files(d), [".can-history.jsonl", "main.md", "slides.json"], "無暫存殘留");
}

#[test]
fn rollback_keeps_unsaved_work_and_main_only() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let p = Project::open(d).unwrap();
    fs::write(d.join("main.md"), "one\n").unwrap();
    fs::write(d.join("slides.json"), "{\"v\":1}").unwrap();
    p.snapshot("", "manual").unwrap();
    let first = p.history().unwrap()[0].id.clone();
    fs::write(d.join("main.md"), "never snapshotted\n").unwrap();
    fs::write(d.join("slides.json"), "{\"v\":2}").unwrap();
    p.rollback(&first, true).unwrap();
    assert_eq!(read(d, "main.md"), "one\n");
    assert_eq!(read(d, "slides.json"), "{\"v\":2}");
    let h = p.history().unwrap();
    assert_eq!(h[0].trigger, format!("rollback_to:{first}"));
    assert_eq!(h[1].trigger, "before_rollback");
    p.rollback(&h[1].id, false).unwrap();
    assert_eq!(read(d, "main.md"), "never snapshotted\n");
}

#[test]
fn torn_tail_and_tampering() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let p = Project::open(d).unwrap();
    fs::write(d.join("main.md"), "one\n").unwrap();
    p.snapshot("", "manual").unwrap();
    fs::write(d.join(FILE), read(d, FILE) + "{\"schema_version\":2,\"id\":\"tor").unwrap();
    fs::write(d.join("main.md"), "two\n").unwrap();
    p.snapshot("", "manual").unwrap();
    let h = p.history().unwrap();
    assert_eq!(h.len(), 2);
    assert!(h.iter().all(|i| i.restorable));

    fs::write(d.join(FILE), read(d, FILE).replacen("one", "0ne", 1)).unwrap();
    let h = p.history().unwrap();
    let bad = h.last().unwrap();
    assert!(!bad.restorable);
    assert!(p.rollback(&bad.id, false).is_err());
    assert_eq!(read(d, "main.md"), "two\n", "校驗失敗時不動磁碟");
}

#[test]
fn save_refuses_to_clobber_external_edit_and_keeps_crlf() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let p = Project::open(d).unwrap();
    fs::write(d.join("main.md"), "a\r\nb\r\n").unwrap();
    let s = p.load().unwrap();
    assert_eq!(s.main.text.as_deref(), Some("a\nb\n"));
    let SaveResult::Saved { sha } = p.save(Doc::Main, "a\nc\n", s.main.sha.as_deref()).unwrap() else { panic!() };
    assert_eq!(read(d, "main.md"), "a\r\nc\r\n");
    fs::write(d.join("main.md"), "external\n").unwrap();
    let r = p.save(Doc::Main, "mine\n", Some(&sha)).unwrap();
    assert_eq!(r, SaveResult::Conflict { text: "external\n".into(), sha: sha256(b"external\n") });
    assert_eq!(read(d, "main.md"), "external\n");
}

fn watching(d: &Path) -> (Arc<Project>, Receiver<External>, can_content_core::watch::Watch) {
    let p = Arc::new(Project::open(d).unwrap());
    p.load().unwrap();
    let (tx, rx) = channel();
    let w = watch(p.clone(), move |e| drop(tx.send(e))).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    while rx.try_recv().is_ok() {}
    (p, rx, w)
}

#[test]
fn atomic_external_save_arrives_within_500ms_and_self_writes_never_echo() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    fs::write(d.join("main.md"), "start").unwrap();
    let (p, rx, _w) = watching(d);

    let mut base = p.load().unwrap().main.sha;
    for i in 0..15 {
        let SaveResult::Saved { sha } = p.save(Doc::Main, &format!("self {i}"), base.as_deref()).unwrap() else { panic!() };
        base = Some(sha);
        std::thread::sleep(Duration::from_millis(60));
    }
    assert!(rx.recv_timeout(Duration::from_millis(900)).is_err(), "自寫不得回環");

    let t = Instant::now();
    fs::write(d.join("main.md.tmp"), "external").unwrap();
    fs::rename(d.join("main.md.tmp"), d.join("main.md")).unwrap();
    let ev = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    println!("external latency {:?}", t.elapsed());
    assert!(t.elapsed() < Duration::from_millis(500), "{:?}", t.elapsed());
    assert!(matches!(ev, External::Main(Content { text: Some(t), .. }) if t == "external"));

    // 外部改回我們剛寫過的內容，也必須看得到（2 秒 TTL 登記表會漏掉這種情況）
    fs::write(d.join("main.md"), "self 14").unwrap();
    let ev = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(matches!(ev, External::Main(Content { text: Some(t), .. }) if t == "self 14"));
}

const DECK: &str = "{\"slides\":[],\"schema_version\":1}";
const DECK_CANONICAL: &str = "{\n  \"schema_version\": 1,\n  \"slides\": []\n}\n";

#[test]
fn half_written_slides_recover() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    fs::write(d.join("slides.json"), DECK).unwrap();
    let (p, rx, _w) = watching(d);
    fs::write(d.join("slides.json"), "{\"slides\":").unwrap();
    assert!(matches!(rx.recv_timeout(Duration::from_secs(3)).unwrap(), External::SlidesInvalid { .. }));
    assert!(p.save(Doc::Slides, DECK, Some(&sha256(DECK.as_bytes()))).is_err());
    assert_eq!(read(d, "slides.json"), "{\"slides\":", "絕不覆寫壞掉的檔案");
    fs::write(d.join("slides.json"), DECK).unwrap();
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(3)).unwrap(),
        External::Slides(Content { text: Some(DECK_CANONICAL.into()), sha: Some(sha256(DECK.as_bytes())) })
    );
}

#[test]
fn slides_save_is_canonical_and_never_touches_main() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    fs::write(d.join("main.md"), "x  \r\n").unwrap();
    let p = Project::open(d).unwrap();
    assert!(matches!(p.save(Doc::Slides, DECK, None).unwrap(), SaveResult::Saved { .. }));
    assert_eq!(read(d, "slides.json"), DECK_CANONICAL);
    assert_eq!(read(d, "main.md"), "x  \r\n");
    assert!(p.save(Doc::Slides, "{}", None).is_err());
}

#[test]
fn assets_dedupe_and_stay_inside_project() {
    use can_content_core::assets::{import, locate};
    let dir = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap();
    let d = root.join("p");
    fs::create_dir(&d).unwrap();
    let png = b"\x89PNG\r\n\x1a\nabc";
    let a = import(&d, png).unwrap();
    assert_eq!(a, import(&d, png).unwrap());
    assert_eq!(files(&d.join("_assets")).len(), 1);
    assert!(import(&d, b"MZ").is_err());
    assert!(locate(&d, &a).is_some());
    fs::write(root.join("secret.png"), png).unwrap();
    assert!(locate(&d, "../secret.png").is_none());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(root.join("secret.png"), d.join("_assets/l.png")).unwrap();
        assert!(locate(&d, "_assets/l.png").is_none());
    }
}

#[test]
fn ignores_noise() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    fs::create_dir_all(d.join("_assets")).unwrap();
    fs::create_dir_all(d.join(".git")).unwrap();
    let (_p, rx, _w) = watching(d);
    for f in [".git/main.md", "other.md", "_assets/a.png.part", "_assets/.DS_Store", "main.md~"] {
        fs::write(d.join(f), "x").unwrap();
    }
    assert!(rx.recv_timeout(Duration::from_millis(700)).is_err());
    fs::write(d.join("_assets/a.png"), "x").unwrap();
    assert_eq!(rx.recv_timeout(Duration::from_secs(3)).unwrap(), External::Assets { names: vec!["a.png".into()] });
}

#[test]
fn versions_can_be_named_and_kept_from_before_an_outside_edit() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let p = Project::open(d).unwrap();
    for t in ["一\n", "二\n", "三\n"] {
        fs::write(d.join("main.md"), t).unwrap();
        p.snapshot("", "manual").unwrap();
    }
    let labels = || p.history().unwrap().into_iter().map(|h| (h.label, h.restorable)).collect::<Vec<_>>();
    let ids: Vec<_> = p.history().unwrap().into_iter().map(|h| h.id).collect();
    p.rename_version(&ids[1], "AI driven 3D").unwrap();
    assert!(p.snapshot("Unity", "manual").unwrap(), "內容沒變時替最新一版命名");
    assert_eq!(labels(), [("Unity".into(), true), ("AI driven 3D".into(), true), (String::new(), true)]);
    p.rename_version(&ids[1], "").unwrap();
    assert_eq!(labels()[1].0, "");
    assert!(p.rename_version("nope", "x").is_err());

    // 別的程式已經寫入「四」，把之前的「三」留住；同樣的內容不重複留
    fs::write(d.join("main.md"), "四\n").unwrap();
    assert_eq!(p.keep(Some("三\n".into()), None, "").unwrap(), ids[0]);
    let kept = p.keep(Some("三點五\n".into()), Some("{\"slides\":[]}".into()), "").unwrap();
    assert_eq!(p.history().unwrap().len(), 4);
    assert_eq!(read(d, "main.md"), "四\n");
    p.rollback(&kept, true).unwrap();
    assert_eq!(read(d, "main.md"), "三點五\n");
}
