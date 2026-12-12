use can_content::{diff, utf16_to_utf8, utf8_to_utf16, ChunkSize, Error, Patch, Store};
use std::sync::{Arc, Barrier};
use unicode_segmentation::UnicodeSegmentation;

struct Rng(u64);

impl Rng {
    fn index(&mut self, bound: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % bound as u64) as usize
    }
}

#[test]
fn ten_thousand_edits_match_independent_string_model() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("ws");
    let mut store = Store::init(&dir).unwrap();
    let mut expected = "繁體 A e\u{301} 👩🏽‍💻 \r\n עברית".to_owned();
    let mut head = store.import("main", &expected).unwrap().id;
    let mut rng = Rng(0xdeca_fbad_1234_5678);
    let samples = ["漢", "🧑‍🧑‍🧒", "A", "\r\n", "\u{301}", "Āא", "🇭🇰"];
    let mut modes = [0; 3];
    for i in 0..10_000 {
        let bounds: Vec<_> = expected
            .grapheme_indices(true)
            .map(|(index, _)| index)
            .chain([expected.len()])
            .collect();
        let start = rng.index(bounds.len());
        let end = (start + 1 + rng.index(3)).min(bounds.len() - 1);
        let mode = if start == end { 0 } else { rng.index(3) };
        modes[mode] += 1;
        let patch = Patch {
            start: bounds[start],
            end: bounds[if mode == 0 { start } else { end }],
            text: if mode == 1 {
                String::new()
            } else {
                samples[rng.index(samples.len())].to_owned()
            },
        };
        expected.replace_range(patch.start..patch.end, &patch.text);
        head = store.edit("main", head, &patch).unwrap().id;
        assert_eq!(store.read(head).unwrap().text(), expected, "step {i}");
    }
    assert!(modes.into_iter().all(|count| count > 1_000));
    assert_eq!(store.verify().unwrap().revisions, 10_001);
}

#[test]
fn graphemes_and_utf16_map_across_piece_boundaries() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("ws");
    let mut store = Store::init_with_chunk_size(&dir, ChunkSize::KiB4).unwrap();
    // The combining mark of this grapheme starts a new blob.
    let text = "x".repeat(4095) + "e\u{301}中👩🏽‍💻\r\nعبر🇭🇰";
    let first = store.import("main", &text).unwrap();
    let snapshot = store.read(first.id).unwrap();
    assert_eq!(snapshot.spans()[0].len, 4096);
    for (start, grapheme) in text.grapheme_indices(true) {
        let range = start..start + grapheme.len();
        let units = utf8_to_utf16(&text, range.clone()).unwrap();
        assert_eq!(utf16_to_utf8(&text, units).unwrap(), range);
    }
    assert!(utf16_to_utf8("😀", 1..2).is_err());
    for invalid in [
        4096,
        4097,                     // combined accent and scalar continuation
        text.find('💻').unwrap(), // ZWJ sequence
        text.find('\n').unwrap(), // CRLF
        text.find('🇰').unwrap(),  // regional indicators
        text.len() + 1,
    ] {
        let patch = Patch {
            start: invalid,
            end: invalid,
            text: "a".into(),
        };
        assert!(matches!(
            store.edit("main", first.id, &patch),
            Err(Error::Input(_))
        ));
    }
    let patch = Patch {
        start: 4095,
        end: 4098,
        text: "字".into(),
    };
    let updated = store.edit("main", first.id, &patch).unwrap().id;
    let mut expected = text;
    expected.replace_range(patch.start..patch.end, &patch.text);
    assert_eq!(store.read(updated).unwrap().text(), expected);
}

#[test]
fn restores_every_version_after_reopen_and_isolates_ten_branches() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("ws");
    let mut store = Store::init(&dir).unwrap();
    let mut expected = "0123456789B".repeat(1800) + "第1版";
    let first = store.import("main", &expected).unwrap().id;
    let mut main = first;
    let mut history = vec![(first, expected.clone())];
    let mut branches = Vec::new();
    for index in 0..1000 {
        if index % 100 == 0 {
            let name = format!("draft-{index}");
            store.branch(&name, &main.to_string()).unwrap();
            let variant = format!("分支{index} ");
            let branch = store
                .edit(
                    &name,
                    main,
                    &Patch {
                        start: 0,
                        end: 0,
                        text: variant.clone(),
                    },
                )
                .unwrap();
            history.push((branch.id, variant + &expected));
            branches.push((name, branch.id));
        }
        let start = (37 * index) % 19000;
        let patch = Patch {
            start,
            end: start + 1,
            text: format!("{}", index % 10),
        };
        expected.replace_range(start..start + 1, &patch.text);
        let updated = store.edit("main", main, &patch).unwrap();
        assert_eq!(updated.parent, Some(main));
        main = updated.id;
        history.push((main, expected.clone()));
    }
    drop(store);
    let mut store = Store::open(&dir).unwrap();
    assert_eq!(store.head("main").unwrap(), main);
    for (name, id) in branches {
        assert_eq!(store.head(&name).unwrap(), id);
    }
    for (id, text) in history {
        assert_eq!(store.read(id).unwrap().text(), text);
    }
    let counts = store.verify().unwrap();
    assert_eq!(counts.revisions, 1011);
    assert_eq!(counts.branches, 11);
    assert_eq!(counts.blobs, 22); // Two initial chunks, ten digits and ten branch prefixes.
}

#[test]
fn concurrent_writers_cannot_both_advance_the_same_expected_head() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("ws");
    let mut store = Store::init(&dir).unwrap();
    let initial = store.import("main", "").unwrap().id;
    let barrier = Arc::new(Barrier::new(2));
    let results = std::thread::scope(|scope| {
        ["字", "📚"]
            .map(|text| {
                let barrier = Arc::clone(&barrier);
                let path = &dir;
                scope.spawn(move || {
                    let mut writer = Store::open(path).unwrap();
                    barrier.wait();
                    writer.edit(
                        "main",
                        initial,
                        &Patch {
                            start: 0,
                            end: 0,
                            text: text.into(),
                        },
                    )
                })
            })
            .map(|handle| handle.join().unwrap())
    });
    let winner = results.iter().find_map(|r| r.as_ref().ok()).unwrap();
    assert_eq!(store.head("main").unwrap(), winner.id);
    assert!(results
        .iter()
        .any(|r| matches!(r, Err(Error::Conflict { expected, actual })
        if *expected == initial && *actual == winner.id)));
    assert_eq!(store.verify().unwrap().revisions, 2);
}

#[test]
fn pinned_ranges_survive_edits_and_identical_imports_keep_distinct_identity() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("ws");
    let mut store = Store::init(&dir).unwrap();
    let first = store.import("main", "引文\r\n旁邊").unwrap();
    let other = store.import("copy", "引文\r\n旁邊").unwrap();
    assert_ne!(first.occurrence, other.occurrence);
    assert_eq!(store.verify().unwrap().blobs, 1);
    let pinned = store.pin("quote", "branch:main", 3..8).unwrap();
    let changed = store
        .edit(
            "main",
            first.id,
            &Patch {
                start: 0,
                end: 8,
                text: "換段落".into(),
            },
        )
        .unwrap();
    assert_ne!(changed.root, first.root);
    assert_eq!(changed.occurrence, first.occurrence);
    drop(store);
    let store = Store::open(&dir).unwrap();
    assert_eq!(store.resolve("quote").unwrap(), pinned);
    assert_eq!(pinned.text, "文\r\n");
    assert_eq!(store.read(other.id).unwrap().text(), "引文\r\n旁邊");
}

#[test]
fn diff_uses_whole_graphemes_and_round_trips_in_each_direction() {
    for (from, to) in [
        ("", "word"),
        ("x", ""),
        ("e", "e\u{301}"),
        ("🇦🇧🇨!", "🇦🇧🇩!"),
        ("a\rX", "a\r\nX"),
    ] {
        for (from, to) in [(from, to), (to, from)] {
            let patch = diff(from, to).unwrap();
            assert!(utf8_to_utf16(from, patch.start..patch.end).is_ok());
            let mut actual = from.to_owned();
            actual.replace_range(patch.start..patch.end, &patch.text);
            assert_eq!(actual, to);
        }
    }
    assert_eq!(diff("", ""), None);
}
