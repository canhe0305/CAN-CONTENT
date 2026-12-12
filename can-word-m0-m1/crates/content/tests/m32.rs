use can_content::{
    forms::{Access, ObjectKind},
    EmbedEdit, Error, Patch, Status, Store,
};
use std::fs;

#[test]
fn projection_is_read_only_and_layout_is_independent_from_text() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut s = Store::init(&db).unwrap();
    let v = s.import("main", "8000 / 8000").unwrap();
    s.branch("other", "branch:main").unwrap();
    s.share_selection("main", v.id, "one", 0..4).unwrap();
    let form = s.share_selection("main", v.id, "two", 7..11).unwrap();
    assert!(s.form("other", v.id).unwrap().items.is_empty());
    let before = tmp.path().join("before");
    let after = tmp.path().join("after");
    s.pack(&before).unwrap();
    for _ in 0..10 {
        assert_eq!(s.form("main", v.id).unwrap().version, 0);
    }
    s.pack(&after).unwrap();
    assert_eq!(fs::read(before).unwrap(), fs::read(after).unwrap());
    let mut items = form.items;
    items.reverse();
    items[0].x = 500;
    items[0].y = 570;
    assert_eq!(s.save_layout("main", v.id, 0, items.clone()).unwrap(), 1);
    assert_eq!(s.save_layout("main", v.id, 1, items.clone()).unwrap(), 1);
    assert_eq!(s.verify().unwrap().revisions, 1);
    let edit = s.edit_object(items[0].id, v.id, None, "9000").unwrap();
    let head = edit.source.selection.unwrap().revision;
    assert_eq!(s.read(head).unwrap().text(), "8000 / 9000");
    s.rename_branch("main", "changed").unwrap();
    let pack = tmp.path().join("archive");
    s.pack(&pack).unwrap();
    let restored = tmp.path().join("restore");
    Store::restore(&pack, &restored).unwrap();
    let mut s = Store::open(&restored).unwrap();
    let form = s.form("changed", head).unwrap();
    assert_eq!(form.items, items);
    assert_eq!(form.projections[0].source.text.as_deref(), Some("9000"));
    assert_eq!(form.projections[1].source.text.as_deref(), Some("8000"));
    s.drop_branch("changed", head).unwrap();
    s.branch("changed", &head.to_string()).unwrap();
    assert!(s.form("changed", head).unwrap().items.is_empty());
    s.verify().unwrap();
}

#[test]
fn batch_matches_single_reads_for_different_anchor_ages_and_moved_or_missing_ranges() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let v = s.import("main", "ABCD").unwrap();
    s.share_selection("main", v.id, "first", 0..1).unwrap();
    let moved = s.move_text("main", v.id, 0..1, 4).unwrap();
    s.share_selection("main", moved.id, "second", 0..2).unwrap();
    let deleted = s
        .edit(
            "main",
            moved.id,
            &Patch {
                start: 3,
                end: 4,
                text: String::new(),
            },
        )
        .unwrap();
    s.share_selection("main", deleted.id, "third", 2..3)
        .unwrap();
    s.bind_object("second", ObjectKind::TextBox, Access::ReadOnly)
        .unwrap();
    let result = s.form("main", deleted.id).unwrap();
    assert_eq!(result.items.len(), 4);
    assert!(result
        .projections
        .iter()
        .any(|p| p.source.status == Status::Missing && !p.editable));
    for p in result.projections {
        assert_eq!(p, s.project_object(p.object.id, None).unwrap());
    }
}

#[test]
fn optimistic_layout_and_content_checks_reject_stale_or_invalid_updates() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut s = Store::init(&db).unwrap();
    let v = s.import("main", "abcd").unwrap();
    let mut other = Store::open(&db).unwrap();
    let old = s.share_selection("main", v.id, "ab", 0..2).unwrap();
    let now = s.share_selection("main", v.id, "cd", 2..4).unwrap();
    assert!(other.save_layout("main", v.id, 0, old.items).is_err());
    let mut items = now.items;
    for kind in 0..4 {
        let mut bad = items.clone();
        match kind {
            0 => bad[0].id = bad[1].id,
            1 => bad[1].id = uuid::Uuid::new_v4(),
            2 => bad[0].x = 901,
            _ => bad[0].page = 512,
        }
        assert!(s.save_layout("main", v.id, 0, bad).is_err());
    }
    s.save_layout("main", v.id, 0, items.clone()).unwrap();
    items.reverse();
    assert!(matches!(
        other.save_layout("main", v.id, 0, items.clone()),
        Err(Error::LayoutConflict { actual: 1, .. })
    ));
    let edited = s.edit_object(items[0].id, v.id, None, "ab").unwrap();
    assert!(matches!(
        other.save_layout("main", v.id, 1, items),
        Err(Error::Conflict { .. })
    ));
    assert!(s.form("main", v.id).is_err());
    assert_eq!(
        s.form("main", edited.source.selection.unwrap().revision)
            .unwrap()
            .version,
        1
    );
}

#[test]
fn failed_share_rolls_back_objects_and_links() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let v = s.import("main", "ab🌳").unwrap();
    s.import("source", "z").unwrap();
    s.pin("z", "branch:source", 0..1).unwrap();
    let current = s
        .edit_embeds(
            "main",
            v.id,
            EmbedEdit::Insert {
                reference: "z",
                position: 1,
            },
        )
        .unwrap();
    for range in [0..0, 0..2, 2..4] {
        assert!(s.share_selection("main", current.id, "bad", range).is_err());
    }
    assert!(s.objects().unwrap().is_empty());
    assert_eq!(s.reference_names().unwrap(), ["z"]);
    s.verify().unwrap();
}

#[test]
fn automatic_pages_do_not_overlap_existing_positions() {
    let tmp = tempfile::tempdir().unwrap();
    let mut s = Store::init(&tmp.path().join("db")).unwrap();
    let v = s.import("main", "0123456789").unwrap();
    let mut items = s.share_selection("main", v.id, "zero", 0..1).unwrap().items;
    items[0].x = 430;
    items[0].y = 150;
    s.save_layout("main", v.id, 0, items.clone()).unwrap();
    for i in 1..10 {
        s.share_selection("main", v.id, &format!("field-{i}"), i..i + 1)
            .unwrap();
    }
    let form = s.form("main", v.id).unwrap();
    assert_eq!(form.items[0], items[0]);
    assert!(form.items.iter().any(|p| p.page == 1));
    for (i, p) in form.items.iter().enumerate() {
        assert!(form.items[..i]
            .iter()
            .all(|q| q.page != p.page || q.x.abs_diff(p.x) >= 700 || q.y.abs_diff(p.y) >= 180));
    }
}

#[test]
fn verification_rejects_tampered_layout() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("db");
    let mut s = Store::init(&db).unwrap();
    let v = s.import("main", "abc").unwrap();
    let item = s.share_selection("main", v.id, "one", 0..1).unwrap().items;
    s.save_layout("main", v.id, 0, item).unwrap();
    let c = rusqlite::Connection::open(db.join("content.sqlite")).unwrap();
    c.execute("INSERT INTO form_layouts SELECT branch,2,revision,'[{}]' FROM form_layouts WHERE version=1",[]).unwrap();
    assert!(matches!(s.verify(), Err(Error::Corrupt(_))));
    assert!(s.form("main", v.id).is_err());
}
