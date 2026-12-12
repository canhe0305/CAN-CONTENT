use can_content::{EmbedEdit, LinkMode, Patch, RelationDraft, SearchScope, Status, Store};
use std::{
    fs,
    sync::{Arc, Barrier},
};

#[test]
fn native_selections_follow_edits_moves_and_renames_without_resurrecting_deleted_text() {
    let temp = tempfile::tempdir().unwrap();
    let mut store = Store::init(&temp.path().join("db")).unwrap();
    let root = store.import("source", "前 👩🏽‍💻 中 後").unwrap();
    let start = "前 ".len();
    let end = start + "👩🏽‍💻".len();
    let fixed = store.pin("fixed", "branch:source", start..end).unwrap();
    let live = store.follow("live", "source", root.id, start..end).unwrap();
    let copy = store
        .copy_selection("copy", "branch:source", start..end)
        .unwrap();
    assert_ne!(copy.occurrence, root.occurrence);
    assert_eq!(
        store.origin(copy.id).unwrap().source.parent_revision,
        Some(root.id)
    );
    assert_eq!(
        store
            .backlinks(&root.id.to_string())
            .unwrap()
            .derived_occurrences,
        [copy.occurrence]
    );
    assert_eq!(store.verify().unwrap().blobs, 1);
    let a = store
        .edit(
            "source",
            root.id,
            &Patch {
                start,
                end: start,
                text: "貼".into(),
            },
        )
        .unwrap();
    let shifted = store.reference(&live.address).unwrap().selection.unwrap();
    assert_eq!(shifted.start, start + "貼".len());
    let len = store.read(a.id).unwrap().text().len();
    let b = store
        .move_text("source", a.id, shifted.start..shifted.end, len)
        .unwrap();
    let moved = store.reference("live").unwrap().selection.unwrap();
    assert_eq!(moved.end, len);
    store.rename_branch("source", "renamed").unwrap();
    assert_eq!(
        store.reference("live").unwrap().selection.unwrap().revision,
        b.id
    );
    assert_eq!(
        store.backlinks("branch:renamed").unwrap().references,
        ["live"]
    );
    let c = store
        .edit(
            "renamed",
            b.id,
            &Patch {
                start: moved.start,
                end: moved.end,
                text: "森林".into(),
            },
        )
        .unwrap();
    let changed = store.reference("live").unwrap();
    assert_eq!(changed.text.as_deref(), Some("森林"));
    let range = changed.selection.unwrap();
    let d = store
        .edit(
            "renamed",
            c.id,
            &Patch {
                start: range.start,
                end: range.end,
                text: String::new(),
            },
        )
        .unwrap();
    assert_eq!(store.reference("live").unwrap().status, Status::Missing);
    store
        .edit(
            "renamed",
            d.id,
            &Patch {
                start: 0,
                end: 0,
                text: "👩🏽‍💻".into(),
            },
        )
        .unwrap();
    assert_eq!(store.reference("live").unwrap().status, Status::Missing);
    assert_eq!(store.resolve("fixed").unwrap(), fixed);
    assert_eq!(store.read(copy.id).unwrap().text(), "👩🏽‍💻");
    store.verify().unwrap();
}

#[test]
fn embed_refresh_freezes_history_preserves_slot_order_and_rejects_cycles() {
    let temp = tempfile::tempdir().unwrap();
    let mut store = Store::init(&temp.path().join("db")).unwrap();
    let a = store.import("a", "[A]").unwrap();
    let b = store.import("b", "roots").unwrap();
    store.follow("from-a", "a", a.id, 1..2).unwrap();
    let incoming = store.follow("from-b", "b", b.id, 0..5).unwrap();
    store.pin("fixed-b", "branch:b", 0..5).unwrap();
    let a1 = store
        .edit_embeds(
            "a",
            a.id,
            EmbedEdit::Insert {
                reference: "from-b",
                position: 2,
            },
        )
        .unwrap();
    let a2 = store
        .edit_embeds(
            "a",
            a1.id,
            EmbedEdit::Insert {
                reference: "fixed-b",
                position: 2,
            },
        )
        .unwrap();
    assert_eq!(store.compose(a2.id).unwrap().text, "[Arootsroots]");
    assert_eq!(store.compose(a2.id).unwrap().embeds[0].name, "from-b");
    let rejected = store
        .edit_embeds(
            "b",
            b.id,
            EmbedEdit::Insert {
                reference: "from-a",
                position: 0,
            },
        )
        .unwrap_err();
    assert!(rejected.to_string().contains("cycle"));
    assert_eq!(store.head("b").unwrap(), b.id);
    assert_eq!(
        store
            .backlinks(&incoming.address)
            .unwrap()
            .embedded_in
            .len(),
        2
    );
    let b2 = store
        .edit(
            "b",
            b.id,
            &Patch {
                start: 0,
                end: 5,
                text: "branches".into(),
            },
        )
        .unwrap();
    let a3 = store.edit_embeds("a", a2.id, EmbedEdit::Refresh).unwrap();
    let composed = store.compose(a3.id).unwrap();
    assert_eq!(composed.text, "[Abranchesroots]");
    assert_eq!(
        composed.embeds[0].selection.as_ref().unwrap().revision,
        b2.id
    );
    assert_eq!(store.compose(a2.id).unwrap().text, "[Arootsroots]");
    let a4 = store
        .edit_embeds("a", a3.id, EmbedEdit::Remove(composed.embeds[1].slot))
        .unwrap();
    assert_eq!(store.compose(a4.id).unwrap().text, "[Abranches]");
    store.drop_branch("b", b2.id).unwrap();
    store.import("b", "branches").unwrap();
    assert_eq!(store.reference("from-b").unwrap().status, Status::Missing);
    assert_eq!(store.compose(a4.id).unwrap().text, "[Abranches]");
    let a5 = store.edit_embeds("a", a4.id, EmbedEdit::Refresh).unwrap();
    assert_eq!(
        store.compose(a5.id).unwrap().embeds[0].status,
        Status::Missing
    );
    store.verify().unwrap();
}

#[test]
fn external_authorization_and_context_distinguish_moved_missing_and_ambiguous_quotes() {
    let temp = tempfile::tempdir().unwrap();
    let mut store = Store::init(&temp.path().join("db")).unwrap();
    let file = temp.path().join("draft.txt");
    let identical_bytes = temp.path().join("other.txt");
    let excerpt = "原句又出現";
    let context = "L".repeat(60) + excerpt + &"R".repeat(60);
    let original = format!("FIRST\n{context}\nSECOND");
    fs::write(&file, &original).unwrap();
    fs::write(&identical_bytes, &original).unwrap();
    let first = store.track_file(&file).unwrap();
    let second = store.track_file(&identical_bytes).unwrap();
    assert_eq!(first.fingerprint, second.fingerprint);
    assert_ne!(first.id, second.id);
    let start = original.find(excerpt).unwrap();
    let reference = store
        .quote_external("excerpt", first.id, start..start + excerpt.len())
        .unwrap();
    assert_eq!(reference.mode, LinkMode::External);
    let rearranged = format!("{context}\nSECOND\nFIRST");
    fs::write(&file, &rearranged).unwrap();
    let moved = store.reference("excerpt").unwrap();
    assert_eq!(moved.external.unwrap().start, 60);
    // Another literal occurrence without matching context is not a second valid binding.
    fs::write(&file, format!("{excerpt}\n{rearranged}")).unwrap();
    assert_eq!(store.reference("excerpt").unwrap().status, Status::Resolved);
    fs::write(&file, format!("{context}\n{context}")).unwrap();
    assert_eq!(
        store.reference("excerpt").unwrap().status,
        Status::Ambiguous
    );
    fs::write(&file, &rearranged).unwrap();
    let renamed = temp.path().join("renamed.txt");
    fs::rename(&file, &renamed).unwrap();
    assert_eq!(store.reference("excerpt").unwrap().status, Status::Missing);
    store.relocate_source(first.id, &renamed).unwrap();
    assert_eq!(
        store.reference("excerpt").unwrap().text.as_deref(),
        Some(excerpt)
    );
    #[cfg(unix)]
    {
        let unrelated = temp.path().join("unrelated.txt");
        fs::write(&unrelated, &rearranged).unwrap();
        fs::rename(&unrelated, &renamed).unwrap();
        assert_eq!(
            store.reference("excerpt").unwrap().status,
            Status::Inaccessible
        );
    }
}

#[test]
fn search_reindexes_cjk_unicode_and_external_edits_without_affecting_authority() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("db");
    let mut store = Store::init(&path).unwrap();
    let first = store
        .import_text(
            "main",
            "新知識在森林裡。知識可以保留。\0尾端查找",
            Some("note.md"),
        )
        .unwrap();
    store.import("other", r#"新知識和 "quotes"。"#).unwrap();
    let text = temp.path().join("ext.md");
    fs::write(&text, "這裡也有新知識").unwrap();
    let file = store.track_file(&text).unwrap();
    let link = store
        .follow("research", "main", first.id, 0.."新知識".len())
        .unwrap();
    let relation = store
        .add_relation(RelationDraft {
            subject: link.address.clone(),
            predicate: "supports".into(),
            object: "claim:01".into(),
            context: "lab".into(),
            author: "test".into(),
            evidence: "note.md".into(),
            previous: None,
        })
        .unwrap();
    assert_eq!(
        store.backlinks(&link.address).unwrap().relations[0],
        relation
    );
    let updated = store
        .add_relation(RelationDraft {
            object: "claim:02".into(),
            previous: Some(relation.id),
            ..relation.record.clone()
        })
        .unwrap();
    assert_eq!(updated.record.previous, Some(relation.id));
    let first_hits = store.search("新知識", SearchScope::All, 10).unwrap();
    assert_eq!(first_hits.hits.len(), 3);
    assert!(first_hits
        .hits
        .iter()
        .any(|hit| hit.reason == "trigram_literal"));
    assert!(first_hits
        .hits
        .iter()
        .any(|hit| hit.reason == "literal_scan"));
    assert_eq!(
        store
            .search("知", SearchScope::Branch("main".into()), 10)
            .unwrap()
            .hits
            .len(),
        2
    );
    assert_eq!(
        store
            .search("知識", SearchScope::Branch("main".into()), 10)
            .unwrap()
            .hits
            .len(),
        2
    );
    assert_eq!(
        store
            .search("尾端查找", SearchScope::All, 10)
            .unwrap()
            .hits
            .len(),
        1
    );
    assert_eq!(
        store
            .search("\"quotes\"", SearchScope::All, 10)
            .unwrap()
            .hits
            .len(),
        1
    );
    fs::write(&text, "新知識移動到這裡").unwrap();
    let ext = store
        .search("移動", SearchScope::Source(file.id), 10)
        .unwrap();
    assert_eq!(ext.hits[0].source, Some(file.id));
    let origin = store.origin(first.id).unwrap();
    let baseline = store.verify().unwrap();
    fs::remove_file(path.join("search.sqlite")).unwrap();
    assert_eq!(store.rebuild_index().unwrap(), 3);
    assert_eq!(store.origin(first.id).unwrap(), origin);
    assert_eq!(store.verify().unwrap(), baseline);
    assert_eq!(store.reference(&link.address).unwrap(), link);
    assert_eq!(store.relations(Some(&link.address)).unwrap().len(), 2);
    store.rename_branch("main", "new").unwrap();
    assert_eq!(
        store
            .search("森林", SearchScope::Branch("new".into()), 1)
            .unwrap()
            .hits[0]
            .branch
            .as_deref(),
        Some("new")
    );
    assert_eq!(
        store
            .search("森林", SearchScope::Revision(first.id), 1)
            .unwrap()
            .hits[0]
            .revision,
        Some(first.id)
    );
}

#[test]
fn restore_is_exact_across_external_offline_snapshots_and_rejects_bad_or_occupied_outputs() {
    let temp = tempfile::tempdir().unwrap();
    let folder = temp.path().join("original");
    let mut store = Store::init(&folder).unwrap();
    let a = store.import("main", "研究：").unwrap();
    let b = store.import("source", "共同文字").unwrap();
    let external_file = temp.path().join("source.txt");
    fs::write(&external_file, "外部摘錄").unwrap();
    let external = store.track_file(&external_file).unwrap();
    let pinned = store
        .quote_external("external", external.id, 0.."外部摘錄".len())
        .unwrap();
    let live = store
        .follow("follow", "source", b.id, 0.."共同文字".len())
        .unwrap();
    store
        .copy_selection("independent", "branch:source", 0.."共同".len())
        .unwrap();
    store.checkpoint("original", "branch:main").unwrap();
    let a1 = store
        .edit_embeds(
            "main",
            a.id,
            EmbedEdit::Insert {
                reference: "follow",
                position: "研究：".len(),
            },
        )
        .unwrap();
    let a2 = store
        .edit_embeds(
            "main",
            a1.id,
            EmbedEdit::Insert {
                reference: "external",
                position: "研究：".len(),
            },
        )
        .unwrap();
    let before = store.compose(a2.id).unwrap();
    let baseline = store.verify().unwrap();
    let _ = store.search("共同", SearchScope::All, 4).unwrap();

    let file = temp.path().join("backup.canpack");
    let pack = store.pack(&file).unwrap();
    assert_eq!(store.pack(&file).unwrap_err().code(), "invalid_input");
    assert_eq!(Store::verify_pack(&file).unwrap(), pack);
    let restored_path = temp.path().join("restored");
    fs::create_dir(&restored_path).unwrap();
    assert_eq!(Store::restore(&file, &restored_path).unwrap(), pack);
    assert!(!restored_path.join("search.sqlite").exists());
    let mut after = Store::open(&restored_path).unwrap();
    assert_eq!(after.workspace_id(), store.workspace_id());
    assert_eq!(after.verify().unwrap(), baseline);
    assert_eq!(after.compose(a2.id).unwrap(), before);
    assert_eq!(after.reference(&live.address).unwrap(), live);
    assert_eq!(
        after.reference(&pinned.address).unwrap().status,
        Status::Inaccessible
    );
    assert_eq!(
        after
            .sources()
            .unwrap()
            .into_iter()
            .find(|s| s.id == external.id)
            .unwrap()
            .path,
        None
    );
    let file_again = temp.path().join("roundtripped.canpack");
    assert_eq!(after.pack(&file_again).unwrap(), pack);
    assert_eq!(fs::read(&file).unwrap(), fs::read(file_again).unwrap());

    let bad = temp.path().join("bad.canpack");
    let mut contents = fs::read(&file).unwrap();
    let digest_byte = contents.len() - 7;
    contents[digest_byte] = if contents[digest_byte] == b'a' {
        b'b'
    } else {
        b'a'
    };
    fs::write(&bad, contents).unwrap();
    assert_eq!(
        Store::verify_pack(&bad).unwrap_err().code(),
        "corrupt_workspace"
    );
    let rejected = temp.path().join("rejected");
    assert!(Store::restore(&bad, &rejected).is_err());
    assert!(!rejected.exists());
    assert!(Store::restore(&file, &restored_path).is_err());
}

#[test]
fn hot_wal_backup_and_read_only_gc_preview_are_consistent() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("db");
    let mut store = Store::init(&path).unwrap();
    let first = store.import("main", "x").unwrap();
    let hold = rusqlite::Connection::open(path.join("content.sqlite")).unwrap();
    hold.execute_batch("BEGIN; SELECT count(*) FROM revisions;")
        .unwrap();
    let barrier = Arc::new(Barrier::new(2));
    std::thread::scope(|scope| {
        let gate = Arc::clone(&barrier);
        let dir = &path;
        scope.spawn(move || {
            let mut writer = Store::open(dir).unwrap();
            let mut revision = first.id;
            gate.wait();
            for _ in 0..30 {
                revision = writer
                    .edit(
                        "main",
                        revision,
                        &Patch {
                            start: 0,
                            end: 0,
                            text: "y".into(),
                        },
                    )
                    .unwrap()
                    .id;
            }
        });
        barrier.wait();
        let file = temp.path().join("hot.canpack");
        let report = store.pack(&file).unwrap();
        let restore = temp.path().join("hot");
        assert_eq!(Store::restore(&file, &restore).unwrap(), report);
        let mut recovered = Store::open(&restore).unwrap();
        let count = recovered.verify().unwrap().revisions;
        assert_eq!(
            recovered
                .read(recovered.head("main").unwrap())
                .unwrap()
                .text()
                .len() as i64,
            count
        );
        assert!((1..=31).contains(&count));
    });
    assert!(path.join("content.sqlite-wal").metadata().unwrap().len() > 32);
    let input = "orphan";
    let hash = blake3::derive_key("can.content blob UTF-8 v1", input.as_bytes());
    hold.execute_batch("ROLLBACK").unwrap();
    hold.execute(
        "INSERT INTO blobs VALUES (?1,?2,6,'utf8/v1')",
        rusqlite::params![hash, input.as_bytes()],
    )
    .unwrap();
    let before = store.verify().unwrap();
    let preview = store.gc_preview().unwrap();
    assert_eq!(preview.retained_versions, 31);
    assert_eq!(preview.orphan_blobs.len(), 1);
    assert_eq!(preview.reclaimable_object_bytes, 6);
    assert_eq!(store.verify().unwrap(), before);
}
