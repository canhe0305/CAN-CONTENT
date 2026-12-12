//! One shared field on a 100 KiB source. No CLI startup or UI time in samples.
use can_content::{
    forms::{Access, ObjectKind},
    Store,
};
use serde_json::json;
use std::time::Instant;

fn p95_ms(samples: &mut [u128]) -> f64 {
    samples.sort_unstable();
    samples[(samples.len() * 95).div_ceil(100) - 1] as f64 / 1_000_000.0
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let tmp = tempfile::tempdir()?;
    let mut store = Store::init(&tmp.path().join("db"))?;
    let source = format!("{}8000", "a".repeat(102400 - 4));
    let mut head = store.import("main", &source)?.id;
    store.follow("budget", "main", head, source.len() - 4..source.len())?;
    let cell = store
        .bind_object(
            "budget",
            ObjectKind::Cell,
            Access::WriteSource { expected: head },
        )?
        .object
        .id;
    let label = store
        .bind_object("budget", ObjectKind::TextBox, Access::ReadOnly)?
        .object
        .id;
    let mut edits = Vec::new();
    let mut projections = Vec::new();
    for i in 1..=1000 {
        let value = (8000 + i).to_string();
        let start = Instant::now();
        let committed = store.edit_object(cell, head, None, &value)?;
        edits.push(start.elapsed().as_nanos());
        head = committed.source.selection.unwrap().revision;
        let start = Instant::now();
        let view = store.project_object(label, None)?;
        projections.push(start.elapsed().as_nanos());
        assert_eq!(view.source.text.as_ref(), Some(&value));
        assert_eq!(view.source.selection.unwrap().revision, head);
    }
    assert_eq!(store.verify()?.revisions, 1001);
    let first = p95_ms(&mut projections[..100]);
    let last = p95_ms(&mut projections[900..]);
    println!(
        "{}",
        json!({
            "inputBlake3":blake3::hash(source.as_bytes()).to_hex().to_string(),
            "bytes":source.len(),"iterations":edits.len(),
            "editP95Ms":p95_ms(&mut edits),"projectionP95Ms":p95_ms(&mut projections),
            "first100ProjectionP95Ms":first,
            "last100ProjectionP95Ms":last,
        })
    );
    Ok(())
}
