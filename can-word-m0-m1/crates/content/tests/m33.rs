use can_content::{sheet::Position, Error, Patch, Store};

fn position() -> Position {
    Position {
        row: 2,
        col: 1,
        page: 3,
        x: 100,
        y: 420,
    }
}

#[test]
fn layout_only_preserves_head_and_round_trips_with_branch() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let id = s.import("main", "🌱\n\n\t8000").unwrap().id;
    assert_eq!(s.sheet_layout("main", id).unwrap().version, 0);
    let (revision, version) = s.save_sheet("main", id, 0, None, vec![position()]).unwrap();
    assert_eq!((revision.id, version), (id, 1));
    assert_eq!(s.verify().unwrap().revisions, 1);
    s.branch("other", "branch:main").unwrap();
    assert!(s.sheet_layout("other", id).unwrap().items.is_empty());
    s.rename_branch("main", "renamed").unwrap();
    let pack = tmp.path().join("archive");
    let out = tmp.path().join("restored");
    s.pack(&pack).unwrap();
    Store::restore(&pack, &out).unwrap();
    let s = Store::open(&out).unwrap();
    assert_eq!(
        s.sheet_layout("renamed", id).unwrap().items,
        vec![position()]
    );
}

#[test]
fn stale_or_invalid_layout_cannot_commit_text_and_vice_versa() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let id = s.import("main", "abc").unwrap().id;
    let patch = Patch {
        start: 1,
        end: 2,
        text: "🌱".into(),
    };
    let (rev, version) = s
        .save_sheet("main", id, 0, Some(&patch), vec![position()])
        .unwrap();
    assert_eq!(version, 1);
    assert_eq!(s.read(rev.id).unwrap().text(), "a🌱c");
    assert!(matches!(
        s.save_sheet("main", id, 1, None, vec![]),
        Err(Error::Conflict { .. })
    ));
    assert!(matches!(
        s.save_sheet(
            "main",
            rev.id,
            0,
            Some(&Patch {
                start: 0,
                end: 1,
                text: "b".into()
            }),
            vec![]
        ),
        Err(Error::LayoutConflict { .. })
    ));
    assert!(s
        .save_sheet("main", rev.id, 1, Some(&patch), vec![])
        .is_err());
    for items in [
        vec![position(), position()],
        vec![Position {
            x: 901,
            ..position()
        }],
    ] {
        assert!(s.save_sheet("main", rev.id, 1, None, items).is_err());
    }
    assert_eq!(
        s.sheet_layout("main", rev.id).unwrap().items,
        vec![position()]
    );
    assert_eq!(s.verify().unwrap().revisions, 2);
}

#[test]
fn failure_in_layout_insert_rolls_back_text() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut s = Store::init(&db).unwrap();
    let id = s.import("main", "abc").unwrap().id;
    rusqlite::Connection::open(db.join("content.sqlite")).unwrap()
        .execute_batch("CREATE TRIGGER reject BEFORE INSERT ON sheet_layouts BEGIN SELECT RAISE(ABORT,'fail'); END").unwrap();
    let patch = Patch {
        start: 1,
        end: 2,
        text: "🌱".into(),
    };
    assert!(s
        .save_sheet("main", id, 0, Some(&patch), vec![position()])
        .is_err());
    assert_eq!(s.sheet_layout("main", id).unwrap().version, 0);
    assert_eq!(s.verify().unwrap().revisions, 1);
}
