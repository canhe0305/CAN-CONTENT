use can_content::{
    forms::{Access, ObjectKind::*},
    EmbedEdit, Error, Patch, Status, Store,
};
use std::{
    fs,
    sync::{Arc, Barrier},
};

#[test]
fn same_bytes_different_occurrences_share_only_explicit_mappings() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut store = Store::init(&db).unwrap();
    let v1 = store.import("main", "8000 / 8000").unwrap();
    store.branch("proposal", "branch:main").unwrap();
    let src = store.follow("budget", "main", v1.id, 7..11).unwrap();
    let access = Access::WriteSource { expected: v1.id };
    let ids = [Text, Cell, TextBox].map(|k| {
        store
            .bind_object(&src.address, k, access)
            .unwrap()
            .object
            .id
    });
    assert_ne!(ids[0], ids[1]);
    assert_ne!(ids[1], ids[2]);
    let before = store.verify().unwrap();
    assert_eq!((before.revisions, before.blobs), (1, 1));
    let view = store.edit_object(ids[1], v1.id, None, "12500").unwrap();
    let v2 = view.source.selection.unwrap().revision;
    assert_eq!(store.read(v2).unwrap().text(), "8000 / 12500");
    assert_eq!(store.head("proposal").unwrap(), v1.id);
    for id in ids {
        let now = store.project_object(id, None).unwrap();
        assert!(now.editable);
        assert_eq!(now.source.text.as_deref(), Some("12500"));
        assert_eq!(now.source.selection.unwrap().occurrence, v1.occurrence);
        let old = store.project_object(id, Some(v1.id)).unwrap();
        assert!(!old.editable);
        assert_eq!(old.source.text.as_deref(), Some("8000"));
    }
    let next = store
        .edit(
            "main",
            v2,
            &Patch {
                start: 7,
                end: 12,
                text: "9000".into(),
            },
        )
        .unwrap();
    assert_eq!(
        store
            .project_object(ids[2], None)
            .unwrap()
            .source
            .text
            .as_deref(),
        Some("9000")
    );
    store.edit_object(ids[0], next.id, None, "9000").unwrap();
    assert_eq!(store.verify().unwrap().revisions, 3);
    assert!(fs::read_dir(&db).unwrap().all(|p| p
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with("content.sqlite")));
}

#[test]
fn utf16_subrange_and_both_insertion_edges_are_local_to_the_object() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let value = "👩🏽‍💻e\u{301}\r\n";
    let v = s.import("main", &format!("前{value}後")).unwrap();
    s.follow("hit", "main", v.id, 3..3 + value.len()).unwrap();
    let id = s
        .bind_object("hit", TextBox, Access::WriteSource { expected: v.id })
        .unwrap()
        .object
        .id;
    for range in [1..2, 2..7, 7..8, 9..10, 0..12] {
        assert!(s.edit_object(id, v.id, Some(range), "x").is_err());
    }
    let mut head = v.id;
    for (range, text, expected) in [
        (0..7, "🌲", "🌲e\u{301}\r\n"),
        (0..0, "A", "A🌲e\u{301}\r\n"),
        (7..7, "B", "A🌲e\u{301}\r\nB"),
    ] {
        let view = s.edit_object(id, head, Some(range), text).unwrap();
        assert_eq!(view.source.text.as_deref(), Some(expected));
        head = view.source.selection.unwrap().revision;
        assert_eq!(s.read(head).unwrap().text(), format!("前{expected}後"));
    }
    assert_eq!(s.verify().unwrap().revisions, 4);
}

#[test]
fn invalidated_boundary_rolls_back_blobs_history_and_head() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let v = s.import("main", "ab").unwrap();
    s.follow("b", "main", v.id, 1..2).unwrap();
    let id = s
        .bind_object("b", Text, Access::WriteSource { expected: v.id })
        .unwrap()
        .object
        .id;
    let before = s.verify().unwrap();
    for value in ["", "\u{301}"] {
        assert!(matches!(
            s.edit_object(id, v.id, None, value),
            Err(Error::Input(_))
        ));
        assert_eq!(s.head("main").unwrap(), v.id);
        assert_eq!(s.verify().unwrap(), before);
    }
    assert_eq!(s.reference("b").unwrap().text.unwrap(), "b");
}

#[test]
fn explicit_permissions_and_crossing_embeds() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let v = s.import("main", "abc").unwrap();
    s.import("other", "xyz").unwrap();
    s.pin("fixed", "branch:other", 0..3).unwrap();
    let path = tmp.path().join("external.txt");
    fs::write(&path, "abc").unwrap();
    let file = s.track_file(&path).unwrap();
    s.quote_external("external", file.id, 0..3).unwrap();
    s.follow("live", "main", v.id, 0..3).unwrap();
    let access = Access::WriteSource { expected: v.id };
    for name in ["fixed", "external", "live"] {
        let view = s.bind_object(name, Text, Access::ReadOnly).unwrap();
        assert!(!view.editable);
        assert!(s.edit_object(view.object.id, v.id, None, "no").is_err());
        if name != "live" {
            assert!(s.bind_object(name, Cell, access).is_err());
        }
    }
    assert_eq!(s.objects().unwrap().len(), 3);
    let id = s.bind_object("live", Cell, access).unwrap().object.id;
    let embedded = s
        .edit_embeds(
            "main",
            v.id,
            EmbedEdit::Insert {
                reference: "fixed",
                position: 1,
            },
        )
        .unwrap();
    assert!(!s.project_object(id, None).unwrap().editable);
    assert!(s.edit_object(id, embedded.id, None, "no").is_err());
    assert_eq!(s.compose(embedded.id).unwrap().text, "axyzbc");
    assert_eq!(fs::read_to_string(path).unwrap(), "abc");
    s.verify().unwrap();
}

#[test]
fn overlapping_or_deleted_selection_never_falls_back_to_equal_text() {
    for (start, end, text, status) in [(0, 3, "z", Status::Ambiguous), (1, 4, "", Status::Missing)]
    {
        let tmp = tempfile::tempdir().unwrap();
        let mut s = Store::init(&tmp.path().join("db")).unwrap();
        let v = s.import("main", "abcd bcd").unwrap();
        s.follow("part", "main", v.id, 1..4).unwrap();
        let id = s
            .bind_object("part", Cell, Access::WriteSource { expected: v.id })
            .unwrap()
            .object
            .id;
        let next = s
            .edit(
                "main",
                v.id,
                &Patch {
                    start,
                    end,
                    text: text.into(),
                },
            )
            .unwrap();
        let p = s.project_object(id, None).unwrap();
        assert!(!p.editable);
        assert_eq!(p.source.status, status);
        assert!(s.edit_object(id, next.id, None, "bad").is_err());
        assert_eq!(s.head("main").unwrap(), next.id);
    }
}

#[test]
fn branch_identity_survives_move_rename_pack_and_name_reuse() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut s = Store::init(&db).unwrap();
    let v = s.import("main", "abc def").unwrap();
    s.follow("a", "main", v.id, 0..3).unwrap();
    let id = s
        .bind_object("a", TextBox, Access::WriteSource { expected: v.id })
        .unwrap()
        .object
        .id;
    s.rename_branch("main", "draft").unwrap();
    let moved = s.move_text("draft", v.id, 0..3, 7).unwrap();
    let view = s.project_object(id, None).unwrap();
    assert_eq!(view.object.branch.as_deref(), Some("draft"));
    assert_eq!(view.source.selection.as_ref().unwrap().start, 4);
    let pack = tmp.path().join("backup");
    s.pack(&pack).unwrap();
    drop(s);
    let dest = tmp.path().join("restored");
    Store::restore(&pack, &dest).unwrap();
    let mut s = Store::open(&dest).unwrap();
    assert_eq!(view, s.project_object(id, None).unwrap());
    let v3 = s
        .edit_object(id, moved.id, None, "XYZ")
        .unwrap()
        .source
        .selection
        .unwrap()
        .revision;
    assert_eq!(s.read(v3).unwrap().text(), " defXYZ");
    s.drop_branch("draft", v3).unwrap();
    s.branch("draft", &v3.to_string()).unwrap();
    assert_eq!(
        s.project_object(id, None).unwrap().source.status,
        Status::Missing
    );
    assert!(s.edit_object(id, v3, None, "bad").is_err());
    assert_eq!(
        s.project_object(id, Some(moved.id))
            .unwrap()
            .source
            .text
            .unwrap(),
        "abc"
    );
    s.verify().unwrap();
}

#[test]
fn concurrent_editors_allow_exactly_one_commit() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut s = Store::init(&db).unwrap();
    let v = s.import("main", "before").unwrap();
    s.follow("live", "main", v.id, 0..6).unwrap();
    let access = Access::WriteSource { expected: v.id };
    let gate = Arc::new(Barrier::new(2));
    let jobs = [(Cell, "a"), (TextBox, "b")].map(|(kind, text)| {
        let id = s.bind_object("live", kind, access).unwrap().object.id;
        let mut other = Store::open(&db).unwrap();
        let gate = gate.clone();
        std::thread::spawn(move || {
            gate.wait();
            other.edit_object(id, v.id, None, text)
        })
    });
    let results = jobs.map(|job| job.join().unwrap());
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(
        results
            .iter()
            .filter(|r| matches!(r, Err(Error::Conflict { .. })))
            .count(),
        1
    );
    assert!(matches!(
        s.bind_object("live", Text, access),
        Err(Error::Conflict { .. })
    ));
    assert_eq!(s.objects().unwrap().len(), 2);
    assert_eq!(s.verify().unwrap().revisions, 2);
}

#[test]
fn managed_media_and_original_survive_object_edit_and_backup() {
    use can_content::{Artifact, DocumentFormat, Migration};
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let source = "8000\n\n![圖](assets/photo.png)\n";
    let image = vec![42; 70_000];
    let v = s
        .migrate_document(
            "main",
            Migration {
                format: DocumentFormat::Markdown,
                original_name: "proposal.md".into(),
                text: source.into(),
                layout: None,
                originals: vec![Artifact {
                    path: "proposal.md".into(),
                    bytes: source.as_bytes().to_vec(),
                }],
                assets: vec![Artifact {
                    path: "assets/photo.png".into(),
                    bytes: image.clone(),
                }],
            },
        )
        .unwrap();
    s.follow("cost", "main", v.id, 0..4).unwrap();
    let mapped = s
        .bind_object("cost", Cell, Access::WriteSource { expected: v.id })
        .unwrap();
    let edited = s.edit_object(mapped.object.id, v.id, None, "9500").unwrap();
    let head = edited.source.selection.as_ref().unwrap().revision;
    let pack = tmp.path().join("packed");
    let dest = tmp.path().join("restored");
    s.pack(&pack).unwrap();
    Store::restore(&pack, &dest).unwrap();
    let mut restored = Store::open(&dest).unwrap();
    assert_eq!(
        restored.original_files(head).unwrap()[0].bytes,
        source.as_bytes()
    );
    assert_eq!(restored.projection_assets(head).unwrap()[0].bytes, image);
    assert_eq!(
        restored.project_object(mapped.object.id, None).unwrap(),
        edited
    );
    assert_eq!(
        restored.read(head).unwrap().text(),
        source.replacen("8000", "9500", 1)
    );
    restored.verify().unwrap();
}

#[test]
fn verify_rejects_tampered_write_grant_on_pinned_source() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut s = Store::init(&db).unwrap();
    let v = s.import("main", "fixed").unwrap();
    s.pin("pin", "branch:main", 0..5).unwrap();
    let pin = s.reference("pin").unwrap();
    let id = uuid::Uuid::new_v4();
    let conn = rusqlite::Connection::open(db.join("content.sqlite")).unwrap();
    conn.execute(
        "INSERT INTO mapped_objects VALUES(?1,'text',?2,1)",
        rusqlite::params![id.as_bytes(), pin.id.as_bytes()],
    )
    .unwrap();
    assert!(matches!(s.verify(), Err(Error::Corrupt(_))));
    assert!(!s.project_object(id, None).unwrap().editable);
    assert!(s.edit_object(id, v.id, None, "overwrite").is_err());
    assert_eq!(s.head("main").unwrap(), v.id);
}

#[test]
fn mapped_edits_preserve_all_retained_versions_and_only_change_the_selected_span() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let v = s.import("main", "文 8000 8000").unwrap();
    s.follow("second", "main", v.id, 9..13).unwrap();
    let ids = [Text, Cell, TextBox].map(|k| {
        s.bind_object("second", k, Access::WriteSource { expected: v.id })
            .unwrap()
            .object
            .id
    });
    let mut history = vec![(v.id, "8000".to_owned())];
    for i in 0..60 {
        let next = format!("第{i}筆 🌳");
        let revision = s
            .edit_object(ids[i % 3], history.last().unwrap().0, None, &next)
            .unwrap()
            .source
            .selection
            .unwrap()
            .revision;
        history.push((revision, next));
    }
    for (i, (rev, value)) in history.into_iter().enumerate() {
        assert_eq!(
            s.project_object(ids[i % 3], Some(rev))
                .unwrap()
                .source
                .text
                .unwrap(),
            value
        );
        assert_eq!(s.read(rev).unwrap().text(), format!("文 8000 {value}"));
    }
    assert_eq!(s.verify().unwrap().revisions, 61);
}
