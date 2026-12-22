use can_input_core::fsio::sha256;
use can_input_core::history::{apply_patch, make_patch, FILE};
use can_input_core::project::{External, Project, SaveResult};
use can_input_core::watch::watch;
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
    assert!(!p.snapshot("same", "manual").unwrap(), "無變更不重複記錄");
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
    assert_eq!(s.main.as_deref(), Some("a\nb\n"));
    let SaveResult::Saved { sha } = p.save_main("a\nc\n", s.main_sha.as_deref()).unwrap() else { panic!() };
    assert_eq!(read(d, "main.md"), "a\r\nc\r\n");
    fs::write(d.join("main.md"), "external\n").unwrap();
    let r = p.save_main("mine\n", Some(&sha)).unwrap();
    assert_eq!(r, SaveResult::Conflict { text: "external\n".into(), sha: sha256(b"external\n") });
    assert_eq!(read(d, "main.md"), "external\n");
}

fn watching(d: &Path) -> (Arc<Project>, Receiver<External>, can_input_core::watch::Watch) {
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

    let mut base = p.load().unwrap().main_sha;
    for i in 0..15 {
        let SaveResult::Saved { sha } = p.save_main(&format!("self {i}"), base.as_deref()).unwrap() else { panic!() };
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
    assert!(matches!(ev, External::Main { text: Some(t), .. } if t == "external"));

    // 外部改回我們剛寫過的內容，也必須看得到（2 秒 TTL 登記表會漏掉這種情況）
    fs::write(d.join("main.md"), "self 14").unwrap();
    let ev = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(matches!(ev, External::Main { text: Some(t), .. } if t == "self 14"));
}

#[test]
fn half_written_slides_recover() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    fs::write(d.join("slides.json"), "{\"v\":1}").unwrap();
    let (_p, rx, _w) = watching(d);
    fs::write(d.join("slides.json"), "{\"v\":").unwrap();
    assert!(matches!(rx.recv_timeout(Duration::from_secs(3)).unwrap(), External::SlidesInvalid { .. }));
    assert_eq!(read(d, "slides.json"), "{\"v\":", "絕不覆寫磁碟");
    fs::write(d.join("slides.json"), "{\"v\":1}").unwrap();
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(3)).unwrap(),
        External::Slides { value: Some(serde_json::json!({"v":1})) }
    );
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
