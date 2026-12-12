//! Compare independent object projections to one scoped read of the same branch.
use can_content::{Patch, Store};
use std::time::Instant;

fn p95(values: &mut [u128]) -> f64 {
    values.sort_unstable();
    values[(values.len() * 95).div_ceil(100) - 1] as f64 / 1e6
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let tmp = tempfile::tempdir()?;
    let mut store = Store::init(&tmp.path().join("db"))?;
    let source = "a".repeat(102400);
    let mut head = store.import("main", &source)?.id;
    for i in 0..24 {
        store.share_selection("main", head, &format!("field-{i}"), i * 40..i * 40 + 16)?;
    }
    for n in 0..1000 {
        head = store
            .edit(
                "main",
                head,
                &Patch {
                    start: 102399,
                    end: 102400,
                    text: if n % 2 == 0 { "b" } else { "a" }.into(),
                },
            )?
            .id;
    }
    let ids = store.form("main", head)?.items;
    let mut single = Vec::new();
    let mut batch = Vec::new();
    for _ in 0..40 {
        let start = Instant::now();
        let views = ids
            .iter()
            .map(|p| store.project_object(p.id, None))
            .collect::<Result<Vec<_>, _>>()?;
        single.push(start.elapsed().as_nanos());
        let start = Instant::now();
        let form = store.form("main", head)?;
        batch.push(start.elapsed().as_nanos());
        assert_eq!(form.projections, views);
    }
    println!(
        "{}",
        serde_json::json!({"sourceBytes":source.len(),"inputBlake3":blake3::hash(source.as_bytes()).to_hex().to_string(),
        "objects":ids.len(),"edits":1000,"iterations":single.len(),"singleLoopP95Ms":p95(&mut single),"batchP95Ms":p95(&mut batch)})
    );
    Ok(())
}
