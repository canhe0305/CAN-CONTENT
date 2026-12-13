use crate::{
    project::sha,
    storage::{read, read_within, sync_dir, write_new},
};
use can_format::MAX_MARKDOWN;
use can_ooxml::{slides, Result, MAX_PACKAGE};
use serde_json::{json, Value};
use std::{ffi::OsString, fs, path::Path};

pub const HELP: &str = "  canword content slides SOURCE.md --out NEW.pptx
  canword content slides SOURCE.pptx --out NEW_DIRECTORY
  canword content slides DIRECTORY --out NEW.pptx  (preserve original layout)";

fn describe(raw: &[u8], deck: &slides::Projection) -> Value {
    let objects: Vec<_> = deck
        .objects
        .iter()
        .map(|o| {
            json!({
                "slide": o.page, "shape": o.id, "line": o.line, "part": o.part,
                "rectEmu": o.rect, "editable": o.editable()
            })
        })
        .collect();
    json!({"version":1,"originalSha256":sha(raw),"slides":deck.slides,"objects":objects,"warnings":deck.warnings})
}
fn load(root: &Path, name: &str, limit: usize) -> Result<Vec<u8>> {
    read_within(root, Path::new(name), limit)
}
fn project_output(dir: &Path, raw: &[u8], deck: &slides::Projection) -> Result<()> {
    let manifest = serde_json::to_vec_pretty(&describe(raw, deck))?;
    if manifest.len() > MAX_MARKDOWN {
        return Err("mapping size limit".into());
    }
    fs::create_dir(dir)?;
    fs::create_dir(dir.join("assets"))?;
    for (name, bytes) in &deck.assets {
        write_new(&dir.join(name), bytes)?;
    }
    write_new(&dir.join("original.pptx"), raw)?;
    write_new(&dir.join("document.md"), deck.markdown.as_bytes())?;
    // Publish the manifest last. Incomplete directories cannot be exported as projects.
    write_new(&dir.join("slides.json"), &manifest)?;
    sync_dir(dir)?;
    Ok(())
}

fn run(src: &Path, dst: &Path) -> Result<Value> {
    if dst.try_exists()? {
        return Err("output already exists; choose a new destination".into());
    }
    // Selecting the extracted Markdown should preserve its parent presentation too.
    let parent = src
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let src = if src
        .file_name()
        .is_some_and(|name| name.eq_ignore_ascii_case("document.md"))
        && (parent.join("slides.json").try_exists()?
            || parent.join("original.pptx").try_exists()?)
    {
        parent
    } else {
        src
    };
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if src.is_file() && ext == "pptx" {
        let raw = read(src, MAX_PACKAGE)?;
        let deck = slides::inspect(&raw)?;
        project_output(dst, &raw, &deck)?;
        return Ok(
            json!({"operation":"import","sourceSha256":sha(&raw),"markdownSha256":sha(deck.markdown.as_bytes()),"slides":deck.slides,"objects":deck.objects.len(),"images":deck.assets.len(),"warnings":deck.warnings,"output":dst}),
        );
    }
    if !dst
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pptx"))
    {
        return Err("expected a new .pptx file".into());
    }
    let (mode, source, raw) = if src.is_dir() {
        let raw = load(src, "original.pptx", MAX_PACKAGE)?;
        let manifest: Value = serde_json::from_slice(&load(src, "slides.json", MAX_MARKDOWN)?)?;
        let before = slides::inspect(&raw)?;
        if manifest != describe(&raw, &before) {
            return Err("source package or mapping conflict".into());
        }
        for (name, bytes) in &before.assets {
            if &load(src, name, MAX_PACKAGE)? != bytes {
                return Err(format!("asset changed: {name}").into());
            }
        }
        let md = String::from_utf8(load(src, "document.md", MAX_MARKDOWN)?)?;
        let mode = if md == before.markdown {
            "original"
        } else {
            "patch"
        };
        drop(before);
        (mode, sha(md.as_bytes()), slides::patch(&raw, &md)?)
    } else if ext == "md" || ext == "markdown" {
        let md = String::from_utf8(read(src, MAX_MARKDOWN)?)?;
        let root = src
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        let bytes = slides::generate(&md, |path| read_within(root, path, MAX_PACKAGE))?;
        ("new", sha(md.as_bytes()), bytes)
    } else {
        return Err(HELP.into());
    };
    let deck = slides::inspect(&raw)?;
    write_new(dst, &raw)?;
    Ok(
        json!({"operation":mode,"sourceSha256":source,"outputSha256":sha(&raw),"slides":deck.slides,"objects":deck.objects.len(),"warnings":deck.warnings,"output":dst}),
    )
}
pub fn cli(args: impl Iterator<Item = OsString>) -> i32 {
    let a: Vec<_> = args.take(4).collect();
    if a.len() == 1 && (a[0] == "--help" || a[0] == "-h") {
        println!("{HELP}");
        return 0;
    }
    if a.len() != 3 || a[1] != "--out" {
        eprintln!("{HELP}");
        return 2;
    }
    match run(Path::new(&a[0]), Path::new(&a[2])) {
        Ok(data) => {
            println!("{}", json!({"ok":true,"data":data}));
            0
        }
        Err(e) => {
            println!("{}", json!({"ok":false,"error":e.to_string()}));
            1
        }
    }
}
