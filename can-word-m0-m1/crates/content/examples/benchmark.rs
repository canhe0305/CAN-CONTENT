//! Release benchmark worker. tools/content_benchmark.py runs one isolated process per case.
use can_content::{Patch, RevisionId, Store};
use can_document_core::{Block, Core, ReplaceRange, Snapshot as ArcSnapshot};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::{
    collections::HashMap,
    hint::black_box,
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};

#[derive(Default)]
struct Samples {
    write: Vec<Duration>,
    prepare: Vec<Duration>,
    switch: Vec<Duration>,
    import: Vec<Duration>,
    branch: Vec<Duration>,
}

#[derive(Serialize)]
struct Latency {
    samples: usize,
    p50_ms: f64,
    p95_ms: f64,
}

fn summary(mut times: Vec<Duration>) -> Option<Latency> {
    if times.is_empty() {
        return None;
    }
    times.sort_unstable();
    let percentile = |p: usize| times[(times.len() * p).div_ceil(100) - 1].as_secs_f64() * 1000.0;
    Some(Latency {
        samples: times.len(),
        p50_ms: percentile(50),
        p95_ms: percentile(95),
    })
}

#[derive(Clone, Copy)]
enum Version {
    Piece(RevisionId),
    Full(i64),
    Arc(usize),
}

struct Full {
    conn: Connection,
}

impl Full {
    fn new(path: &Path) -> Self {
        std::fs::create_dir(path).unwrap();
        let conn = Connection::open(path.join("content.sqlite")).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE revisions (
                 id INTEGER PRIMARY KEY,
                 parent INTEGER REFERENCES revisions(id),
                 text BLOB NOT NULL
             );
             CREATE TABLE branches (
                 name TEXT PRIMARY KEY,
                 head INTEGER NOT NULL REFERENCES revisions(id)
             ) WITHOUT ROWID;",
        )
        .unwrap();
        Self { conn }
    }

    fn read(conn: &Connection, revision: i64) -> String {
        let bytes: Vec<u8> = conn
            .query_row(
                "SELECT text FROM revisions WHERE id = ?1",
                [revision],
                |r| r.get(0),
            )
            .unwrap();
        String::from_utf8(bytes).unwrap()
    }
}

#[derive(Default)]
struct ArcTree {
    cores: HashMap<String, Core>,
    versions: Vec<ArcSnapshot>,
}

enum Engine {
    Piece(Store),
    Full(Full),
    Arc(ArcTree),
}

impl Engine {
    fn import(&mut self, name: &str, text: &str) -> Version {
        match self {
            Self::Piece(store) => Version::Piece(store.import(name, text).unwrap().id),
            Self::Full(full) => {
                let tx = full.conn.transaction().unwrap();
                tx.execute(
                    "INSERT INTO revisions (text) VALUES (?1)",
                    [text.as_bytes()],
                )
                .unwrap();
                let id = tx.last_insert_rowid();
                tx.execute("INSERT INTO branches VALUES (?1, ?2)", params![name, id])
                    .unwrap();
                tx.commit().unwrap();
                Version::Full(id)
            }
            Self::Arc(tree) => {
                let core = Core::with_history_limit(
                    vec![Block {
                        id: "text".into(),
                        text: Arc::from(text),
                    }],
                    1,
                )
                .unwrap();
                tree.versions.push(core.snapshot());
                tree.cores.insert(name.into(), core);
                Version::Arc(tree.versions.len() - 1)
            }
        }
    }

    fn branch(&mut self, name: &str, from: Version) {
        match (self, from) {
            (Self::Piece(store), Version::Piece(revision)) => {
                store.branch(name, &revision.to_string()).unwrap();
            }
            (Self::Full(full), Version::Full(revision)) => {
                full.conn
                    .execute(
                        "INSERT INTO branches VALUES (?1, ?2)",
                        params![name, revision],
                    )
                    .unwrap();
            }
            _ => panic!("branching needs a durable engine"),
        }
    }

    fn edit(
        &mut self,
        name: &str,
        version: Version,
        patch: &Patch,
        samples: &mut Samples,
    ) -> Version {
        match (self, version) {
            (Self::Piece(store), Version::Piece(revision)) => {
                let snapshot = store.read(revision).unwrap();
                let start = Instant::now();
                let plan = snapshot.plan_edit(patch, store.chunk_size()).unwrap();
                samples.prepare.push(start.elapsed());
                drop(black_box(plan));
                let start = Instant::now();
                let next = store.edit(name, revision, patch).unwrap();
                samples.write.push(start.elapsed());
                Version::Piece(next.id)
            }
            (Self::Full(full), Version::Full(revision)) => {
                let mut text = Full::read(&full.conn, revision);
                let start = Instant::now();
                text.replace_range(patch.start..patch.end, &patch.text);
                black_box(&text);
                samples.prepare.push(start.elapsed());
                let start = Instant::now();
                let tx = full.conn.transaction().unwrap();
                let head: i64 = tx
                    .query_row("SELECT head FROM branches WHERE name = ?1", [name], |r| {
                        r.get(0)
                    })
                    .unwrap();
                assert_eq!(head, revision);
                let mut text = Full::read(&tx, revision);
                text.replace_range(patch.start..patch.end, &patch.text);
                tx.execute(
                    "INSERT INTO revisions (parent, text) VALUES (?1, ?2)",
                    params![revision, text.as_bytes()],
                )
                .unwrap();
                let id = tx.last_insert_rowid();
                tx.execute(
                    "UPDATE branches SET head = ?1 WHERE name = ?2",
                    params![id, name],
                )
                .unwrap();
                tx.commit().unwrap();
                samples.write.push(start.elapsed());
                Version::Full(id)
            }
            (Self::Arc(tree), Version::Arc(_)) => {
                let core = tree.cores.get_mut(name).unwrap();
                let before = core.snapshot();
                let text = &before.blocks["text"].text;
                let start = text[..patch.start].encode_utf16().count();
                let end = start + text[patch.start..patch.end].encode_utf16().count();
                let start_clock = Instant::now();
                core.replace_ranges(
                    before.revision,
                    vec![ReplaceRange {
                        id: "text".into(),
                        utf16: start..end,
                        text: patch.text.clone(),
                    }],
                )
                .unwrap();
                tree.versions.push(core.snapshot());
                samples.prepare.push(start_clock.elapsed());
                Version::Arc(tree.versions.len() - 1)
            }
            _ => unreachable!(),
        }
    }

    fn check_switch(&self, version: Version, expected: blake3::Hash, samples: &mut Samples) {
        let start = Instant::now();
        let actual = match (self, version) {
            (Self::Piece(store), Version::Piece(id)) => {
                let snapshot = store.read(id).unwrap();
                samples.switch.push(start.elapsed());
                blake3::hash(snapshot.text().as_bytes())
            }
            (Self::Full(full), Version::Full(id)) => {
                let text = Full::read(&full.conn, id);
                samples.switch.push(start.elapsed());
                blake3::hash(text.as_bytes())
            }
            (Self::Arc(tree), Version::Arc(index)) => {
                let text = black_box(Arc::clone(&tree.versions[index].blocks["text"].text));
                samples.switch.push(start.elapsed());
                blake3::hash(text.as_bytes())
            }
            _ => unreachable!(),
        };
        assert_eq!(actual, expected);
    }
}

fn corpus(seed: u64, bytes: usize) -> String {
    let mut state = seed;
    let mut out = String::with_capacity(bytes);
    while out.len() + 5 <= bytes {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
        out.push(char::from(b'a' + ((state >> 32) % 26) as u8));
        out.push(char::from_u32(0x4e00 + ((state >> 40) % 1024) as u32).unwrap());
        out.push(if state & 15 == 0 { '\n' } else { ' ' });
    }
    out.extend(std::iter::repeat_n('x', bytes - out.len()));
    out
}

fn local_patch(current: &str, step: usize) -> Patch {
    let start = current.floor_char_boundary(step.wrapping_mul(16729) % (current.len() - 1));
    let end = start + current[start..].chars().next().unwrap().len_utf8();
    Patch {
        start,
        end,
        text: format!("q{step:04x}"),
    }
}

fn make_patch(workload: &str, current: &str, step: usize) -> Patch {
    match workload {
        "append-100k" => Patch {
            start: current.len(),
            end: current.len(),
            text: corpus(step as u64 + 1000, 128),
        },
        "paste-100k" => {
            let start = current.floor_char_boundary(step * 2531 % current.len());
            Patch {
                start,
                end: start,
                text: corpus(step as u64 + 2000, 16384),
            }
        }
        "reorder-100k" => {
            let start = current.floor_char_boundary(step * 1277 % 51200);
            let middle = current.floor_char_boundary(start + 4096);
            let end = current.floor_char_boundary(middle + 4096);
            Patch {
                start,
                end,
                text: current[middle..end].to_owned() + &current[start..middle],
            }
        }
        "replace-1m" => Patch {
            start: 0,
            end: current.len(),
            text: corpus(step as u64 + 3000, 1048576),
        },
        _ => local_patch(current, step),
    }
}

#[derive(Serialize)]
struct Files {
    db_bytes: u64,
    wal_bytes: u64,
    shm_bytes: u64,
}

fn file_sizes(path: &Path) -> Files {
    let bytes = |name| path.join(name).metadata().map_or(0, |info| info.len());
    Files {
        db_bytes: bytes("content.sqlite"),
        wal_bytes: bytes("content.sqlite-wal"),
        shm_bytes: bytes("content.sqlite-shm"),
    }
}

fn main() {
    let args: Vec<_> = std::env::args().collect();
    let [_, engine_name, workload] = args.as_slice() else {
        panic!("usage: benchmark ENGINE WORKLOAD");
    };
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("workspace");
    let mut engine = match engine_name.as_str() {
        "arc" => Engine::Arc(ArcTree::default()),
        "full" => Engine::Full(Full::new(&path)),
        size => Engine::Piece(
            Store::init_with_chunk_size(&path, size.parse::<u32>().unwrap().try_into().unwrap())
                .unwrap(),
        ),
    };

    let (bytes, edits, documents, branches) = match workload.as_str() {
        "local-10k-chars" => (25000, 300, 1, 0), // 5 bytes per 3 scalars, with a 3-byte CJK scalar
        "local-100k" => (102400, 1000, 1, 0),
        "local-1m" => (1048576, 160, 1, 0),
        "append-100k" => (102400, 120, 1, 0),
        "paste-100k" | "reorder-100k" => (102400, 40, 1, 0),
        "replace-1m" => (1048576, 36, 1, 0),
        "independent-100-docs" => (25000, 0, 100, 0),
        "cross-branch-100k" => (102400, 20, 1, 10),
        _ => panic!("unknown workload"),
    };
    let mut samples = Samples::default();
    let mut fixture_hash = blake3::Hasher::new();
    let mut initial_scalars = 0;
    let mut initial_bytes = 0;

    for document in 0..documents {
        let seed = if document >= 98 {
            document - 98
        } else {
            document
        };
        let initial = if workload == "local-10k-chars" || workload == "independent-100-docs" {
            // Truncate by scalars to exactly 10,000 characters.
            corpus(seed, bytes).chars().take(10_000).collect::<String>()
        } else {
            corpus(seed, bytes)
        };
        initial_scalars += initial.chars().count();
        initial_bytes += initial.len();
        fixture_hash.update(initial.as_bytes());
        let name = format!("doc-{document}");
        let start = Instant::now();
        let first = engine.import(&name, &initial);
        samples.import.push(start.elapsed());
        engine.check_switch(first, blake3::hash(initial.as_bytes()), &mut samples);
        for branch in 0..branches.max(1) {
            let name = if branches == 0 {
                name.clone()
            } else {
                let name = format!("fork-{branch}");
                let start = Instant::now();
                engine.branch(&name, first);
                samples.branch.push(start.elapsed());
                name
            };
            let mut current = initial.clone();
            let mut history = vec![(first, blake3::hash(initial.as_bytes()))];
            let mut head = first;
            for step in 1..=edits {
                let patch = make_patch(workload, &current, branch * edits + step);
                fixture_hash.update(&(patch.start as u64).to_le_bytes());
                fixture_hash.update(&(patch.end as u64).to_le_bytes());
                fixture_hash.update(blake3::hash(patch.text.as_bytes()).as_bytes());
                head = engine.edit(&name, head, &patch, &mut samples);
                current.replace_range(patch.start..patch.end, &patch.text);
                history.push((head, blake3::hash(current.as_bytes())));
                let (ref_id, hash) = history[(step * 773) % history.len()];
                engine.check_switch(ref_id, hash, &mut samples);
            }
            engine.check_switch(head, blake3::hash(current.as_bytes()), &mut samples);
        }
    }

    let storage = path.exists().then(|| {
        let active = file_sizes(&path);
        let observer = Connection::open(path.join("content.sqlite")).unwrap();
        let (busy, _, _): (i64, i64, i64) = observer.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!(busy, 0);
        let checkpointed = file_sizes(&path);
        let sqlite: String = observer.query_row("SELECT sqlite_version()", [], |r| r.get(0)).unwrap();
        let indexes: Option<i64> = observer.query_row(
            "SELECT coalesce(sum(pgsize), 0) FROM dbstat WHERE name IN (SELECT name FROM sqlite_schema WHERE type = 'index')",
            [], |r| r.get(0)
        ).ok();
        serde_json::json!({
            "active": active, "checkpointed": checkpointed, "sqlite": sqlite,
            "secondary_index_bytes": indexes, "external_objects_bytes": 0,
            "search_index_bytes": 0, "cache_bytes": 0
        })
    });
    println!(
        "{}",
        serde_json::json!({
            "engine": engine_name, "workload": workload, "blake3_fixture": fixture_hash.finalize().to_hex().as_str(),
            "initial_scalars": initial_scalars, "initial_bytes": initial_bytes, "documents": documents,
            "edit_count": edits * branches.max(1), "branches": branches,
            "prepare": summary(samples.prepare), "durable_edit": summary(samples.write),
            "version_switch": summary(samples.switch), "import": summary(samples.import),
            "create_branch": summary(samples.branch), "storage": storage,
        })
    );
}
