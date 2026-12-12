use can_content::{Artifact, DocumentFormat, Migration, Patch, Store};
use std::fs;

#[test]
fn managed_files_survive_history_backup_restore_and_legacy_rollback() {
    let root = tempfile::tempdir().unwrap();
    let location = root.path().join("workspace");
    let mut store = Store::init(&location).unwrap();
    let old_image = vec![0x89; 67_001];
    let source = "舊文\r\n\r\n![圖](assets/original.png)\r\n";
    let revision = store
        .migrate_document(
            "main",
            Migration {
                format: DocumentFormat::LegacyProject,
                original_name: "legacy.canword".into(),
                text: source.into(),
                layout: None,
                originals: vec![
                    Artifact {
                        path: "document.md".into(),
                        bytes: source.as_bytes().to_vec(),
                    },
                    Artifact {
                        path: ".can/history.json".into(),
                        bytes: br#"{"revision":13}"#.to_vec(),
                    },
                    Artifact {
                        path: "assets/original.png".into(),
                        bytes: old_image.clone(),
                    },
                ],
                assets: vec![Artifact {
                    path: "assets/original.png".into(),
                    bytes: old_image.clone(),
                }],
            },
        )
        .unwrap();
    store
        .branch("experiment", &revision.id.to_string())
        .unwrap();
    let first = store
        .checkout(revision.id, &root.path().join("old-projection"))
        .unwrap();
    assert_eq!(fs::read(first.markdown_path).unwrap(), source.as_bytes());
    let edited = store
        .commit_projection(
            "main",
            revision.id,
            "新文\n",
            Some(&[Artifact {
                path: "assets/new.png".into(),
                bytes: vec![1, 2, 3, 4],
            }]),
        )
        .unwrap();
    let stale = store
        .commit_projection("main", revision.id, "lost writer", None)
        .unwrap_err();
    assert_eq!(stale.code(), "revision_conflict");
    let experiment = store
        .edit(
            "experiment",
            revision.id,
            &Patch {
                start: 0,
                end: 0,
                text: "獨立 ".into(),
            },
        )
        .unwrap();
    assert_eq!(
        store.projection_assets(experiment.id).unwrap()[0].bytes,
        old_image
    );
    assert_eq!(
        store.projection_assets(edited.id).unwrap()[0].path,
        "assets/new.png"
    );
    let copied = store
        .copy_selection("copy", "branch:experiment", 0..3)
        .unwrap();
    assert_eq!(
        store.projection_assets(copied.id).unwrap()[0].bytes,
        old_image
    );
    assert!(store.managed_document(copied.id).unwrap().is_none());

    let archive = root.path().join("backup.canpack");
    let packed = store.pack(&archive).unwrap();
    let restored = root.path().join("restored");
    assert_eq!(Store::restore(&archive, &restored).unwrap(), packed);
    let store = Store::open(&restored).unwrap();
    assert_eq!(store.read(edited.id).unwrap().text(), "新文\n");
    let rollback = root.path().join("legacy-copy");
    assert_eq!(store.rollback(edited.id, &rollback).unwrap(), 3);
    assert_eq!(
        fs::read(rollback.join("document.md")).unwrap(),
        source.as_bytes()
    );
    assert_eq!(
        fs::read(rollback.join(".can/history.json")).unwrap(),
        br#"{"revision":13}"#
    );
    assert_eq!(
        fs::read(rollback.join("assets/original.png")).unwrap(),
        old_image
    );
    assert!(store.rollback(edited.id, &rollback).is_err());
}

#[test]
fn invalid_import_and_asset_commit_leave_no_new_head_or_staged_objects() {
    let root = tempfile::tempdir().unwrap();
    let mut store = Store::init(&root.path().join("workspace")).unwrap();
    let invalid = Migration {
        format: DocumentFormat::Markdown,
        original_name: "note.md".into(),
        text: "bad".into(),
        layout: None,
        originals: vec![Artifact {
            path: "../user-file".into(),
            bytes: vec![1],
        }],
        assets: Vec::new(),
    };
    assert!(store.migrate_document("bad", invalid).is_err());
    assert!(store.branches().unwrap().is_empty());
    let origin = store.import("main", "safe").unwrap();
    let baseline = store.verify().unwrap();
    let blocked = store.commit_projection(
        "main",
        origin.id,
        "new",
        Some(&[Artifact {
            path: ".can/original.docx".into(),
            bytes: vec![4, 5],
        }]),
    );
    assert!(blocked.is_err());
    assert_eq!(store.verify().unwrap(), baseline);
    assert_eq!(store.read(origin.id).unwrap().text(), "safe");
    assert_eq!(store.head("main").unwrap(), origin.id);
}
