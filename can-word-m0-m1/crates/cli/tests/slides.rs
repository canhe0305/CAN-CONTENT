use serde_json::Value;
use std::{fs, path::Path, process::Command};
use tempfile::tempdir;

fn run(root: &Path, src: &str, dst: &str, success: bool) -> Value {
    let r = Command::new(env!("CARGO_BIN_EXE_canword"))
        .current_dir(root)
        .args(["content", "slides", src, "--out", dst])
        .output()
        .unwrap();
    assert_eq!(
        r.status.success(),
        success,
        "{}",
        String::from_utf8_lossy(&r.stdout)
    );
    let result: Value = serde_json::from_slice(&r.stdout).unwrap();
    assert_eq!(result["ok"], success);
    result["data"].clone()
}
fn fixture(root: &Path) {
    fs::create_dir(root.join("assets")).unwrap();
    fs::write(
        root.join("assets/image1.png"),
        include_bytes!("../../../docs/spec-v0.3/reference-v0.1/example/assets/work.png"),
    )
    .unwrap();
    fs::write(
        root.join("demo.md"),
        "# 交換 & mapping\n\n## 第二頁\n\n- 照明 <通行>\n\n![圖示](assets/image1.png)\n",
    )
    .unwrap();
    assert_eq!(run(root, "demo.md", "first.pptx", true)["slides"], 2);
    assert_eq!(run(root, "first.pptx", "project", true)["images"], 1);
}
#[test]
fn markdown_and_assets_survive_both_directions() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let md = fs::read_to_string(root.join("demo.md")).unwrap();
    let doc = root.join("project/document.md");
    assert_eq!(md, fs::read_to_string(&doc).unwrap());
    assert_eq!(
        fs::read(root.join("assets/image1.png")).unwrap(),
        fs::read(root.join("project/assets/image1.png")).unwrap()
    );
    assert_eq!(
        run(root, "project", "same.pptx", true)["operation"],
        "original"
    );
    assert_eq!(
        fs::read(root.join("first.pptx")).unwrap(),
        fs::read(root.join("same.pptx")).unwrap()
    );
    let edited = md
        .replace("照明 <通行>", "通行 & 照明 🏔")
        .replace("第二頁", "邊界");
    fs::write(&doc, &edited).unwrap();
    assert_eq!(
        run(root, "project/document.md", "updated.pptx", true)["operation"],
        "patch"
    );
    run(root, "updated.pptx", "readback", true);
    assert_eq!(
        edited,
        fs::read_to_string(root.join("readback/document.md")).unwrap()
    );
}
#[test]
fn a_moved_picture_is_written_back_and_read_again() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let doc = root.join("project/document.md");
    let md = fs::read_to_string(&doc).unwrap();
    let image = "![圖示](assets/image1.png)";
    // Moving a picture in an existing deck edits only its frame.
    let moved = md.replace(image, "![圖示](assets/image1.png \"can:600,40,300,200\")");
    fs::write(&doc, &moved).unwrap();
    assert_eq!(
        run(root, "project/document.md", "moved.pptx", true)["operation"],
        "patch"
    );
    run(root, "moved.pptx", "again", true);
    let again = root.join("again/document.md");
    assert_eq!(moved, fs::read_to_string(&again).unwrap());
    let twice = moved.replace("600,40,300,200", "-30,300,150,100");
    fs::write(&again, &twice).unwrap();
    assert_eq!(
        run(root, "again/document.md", "twice.pptx", true)["operation"],
        "patch"
    );
    run(root, "twice.pptx", "third", true);
    assert_eq!(
        twice,
        fs::read_to_string(root.join("third/document.md")).unwrap()
    );
    // A new deck keeps the placed rectangle exactly.
    fs::write(root.join("placed.md"), &twice).unwrap();
    run(root, "placed.md", "placed.pptx", true);
    run(root, "placed.pptx", "fourth", true);
    assert_eq!(
        twice,
        fs::read_to_string(root.join("fourth/document.md")).unwrap()
    );
    // Resetting to automatic layout needs a rebuilt deck, never a silent loss.
    fs::write(&again, &md).unwrap();
    run(root, "again/document.md", "reset.pptx", false);
}
#[test]
fn a_moved_text_box_keeps_its_place_through_edits() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let doc = root.join("project/document.md");
    let md = fs::read_to_string(&doc).unwrap();
    // Move one box and rewrite its text in the same save; the other boxes stay as they were.
    let moved = md.replace("- 照明 <通行>", "- 夜間 <照明> <!-- can:520,380,360,60 -->");
    fs::write(&doc, &moved).unwrap();
    assert_eq!(
        run(root, "project/document.md", "moved.pptx", true)["operation"],
        "patch"
    );
    run(root, "moved.pptx", "again", true);
    assert_eq!(
        moved,
        fs::read_to_string(root.join("again/document.md")).unwrap()
    );
    // A new deck from the same Markdown keeps the rectangle and reads back unchanged.
    fs::write(root.join("again/new.md"), &moved).unwrap();
    run(root, "again/new.md", "new.pptx", true);
    run(root, "new.pptx", "third", true);
    assert_eq!(
        moved,
        fs::read_to_string(root.join("third/document.md")).unwrap()
    );
    // DOCX does not show the position comment.
    let r = Command::new(env!("CARGO_BIN_EXE_canword"))
        .current_dir(root.join("again"))
        .args(["new", "new.md", "--out", "out.docx"])
        .output()
        .unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stdout));
}
#[test]
fn formatting_numbers_and_sizes_survive_both_directions() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    let md = "# 標題\n\n正文 **粗體** 與 *斜體* 和 ***兩者***\n\n3. 第三項\n\n4. 第四項\n\n<!-- can:style h1=48 h2=30 body=24 -->\n";
    fs::write(root.join("f.md"), md).unwrap();
    run(root, "f.md", "f.pptx", true);
    run(root, "f.pptx", "back", true);
    assert_eq!(
        md,
        fs::read_to_string(root.join("back/document.md")).unwrap()
    );
    // Formatted text is read-only in place; plain edits elsewhere still patch.
    let doc = root.join("back/document.md");
    fs::write(&doc, md.replace("第三項", "改過")).unwrap();
    assert_eq!(
        run(root, "back/document.md", "g.pptx", true)["operation"],
        "patch"
    );
    fs::write(&doc, md.replace("粗體", "改")).unwrap();
    run(root, "back/document.md", "h.pptx", false);
}
#[test]
fn never_overwrite_or_lose_an_unmapped_edit() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    fixture(root);
    let source = fs::read(root.join("first.pptx")).unwrap();
    run(root, "demo.md", "first.pptx", false);
    run(root, "first.pptx", "project", false);
    assert_eq!(fs::read(root.join("first.pptx")).unwrap(), source);
    let doc = root.join("project/document.md");
    let md = fs::read_to_string(&doc).unwrap();
    for bad in [
        format!("{md}extra"),
        md.replace("## ", "# "),
        md.replace("![圖示]", "![changed]"),
        md.replace("\n\n", "\nadded\n"),
    ] {
        fs::write(&doc, bad).unwrap();
        run(root, "project", "no.pptx", false);
        assert!(!root.join("no.pptx").exists());
    }
    fs::write(doc, md).unwrap();
    fs::write(root.join("project/assets/image1.png"), b"bad").unwrap();
    run(root, "project", "no.pptx", false);
    fs::write(root.join("project/slides.json"), b"{}").unwrap();
    run(root, "project", "no.pptx", false);
}
#[test]
fn invalid_sources_and_unsafe_assets_are_rejected() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    for md in [
        "![](assets/../private.png)",
        "![](https://example.org/a.jpg)",
        "![](assets/missing.png)",
        "| unsupported |",
        "~~~\n## fake\n~~~",
        "---\nkey: value\n---",
    ] {
        fs::write(root.join("a.md"), md).unwrap();
        run(root, "a.md", "new.pptx", false);
        assert!(!root.join("new.pptx").exists());
    }
    fs::write(root.join("bad.pptx"), "not a zip").unwrap();
    run(root, "bad.pptx", "no", false);
    assert!(!root.join("no").exists());
}
